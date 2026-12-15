import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp, readFile, mkdir, writeFile, rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {directoryStore, publishEdition} from "../scripts/publish-mobile-edition.mjs";
import {verifyMobilePublication} from "../scripts/verify-mobile-publication.mjs";
import {digest} from "../scripts/mobile-editions.mjs";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {editionResponse} from "./editions.mjs";
import {webDestination} from "./destinations.mjs";
import {associationResponse} from "./associated-domains.mjs";

async function stageEdition(staging, revision, major) {
  const data = Buffer.from(JSON.stringify({revision}));
  const sha256 = digest(data);
  const url = "packs/" + sha256 + ".json";
  const manifest = {schema: {major, minor: 0}, source_revision: revision, reader_capabilities: ["sorting-v1"],
    packs: {sorting: {url, bytes: data.length, sha256, dependencies: []}}};
  const id = digest(Buffer.from(JSON.stringify(manifest)));
  await mkdir(join(staging, "packs"), {recursive: true});
  await writeFile(join(staging, url), data);
  await mkdir(join(staging, id), {recursive: true});
  await writeFile(join(staging, id, "manifest.json"), JSON.stringify({...manifest, id}));
  return {id, url: id + "/manifest.json"};
}

test("immutable editions publish first, interrupted publication retains the pointer, and rollback restores earlier data", async () => {
  const path = await mkdtemp(join(tmpdir(), "elise-editions-"));
  try {
    const staging = join(path, "stage");
    const store = directoryStore(join(path, "store"));
    const first = await stageEdition(staging, "published-one", 1);
    const later = await stageEdition(staging, "published-two", 2);
    await publishEdition(staging, first.id, store);
    const interrupted = {...store, put: async (file, bytes) => {
      if (file.endsWith("/manifest.json")) throw Error("upload interrupted");
      await store.put(file, bytes);
    }};
    await assert.rejects(publishEdition(staging, later.id, interrupted), /interrupted/);
    assert.equal((await store.getPointer()).editions[0].id, first.id);
    const manifest = join(staging, later.id, "manifest.json");
    const canonical = await readFile(manifest);
    await writeFile(manifest, Buffer.concat([canonical, Buffer.from("\n")]));
    await assert.rejects(publishEdition(staging, later.id, store), /v1 publisher format/);
    assert.equal((await store.getPointer()).editions[0].id, first.id);
    await writeFile(manifest, canonical);
    await publishEdition(staging, later.id, store);
    assert.equal((await store.getPointer()).editions[0].id, later.id);
    const env = {EDITIONS:{get:async key=> {
      const body = await readFile(join(path,"store",key));
      return {body, size:body.length,httpEtag:"fixture"};
    }}};
    const immutable = await editionResponse(new Request("https://example.test/editions/" + first.url), env);
    assert.match(immutable.headers.get("cache-control"), /immutable/);
    const packUrl = (await immutable.json()).packs.sorting.url;
    const pack = await editionResponse(new Request("https://example.test/editions/" + packUrl), env);
    assert.match(pack.headers.get("cache-control"), /immutable/);
    assert.deepEqual(await pack.json(), {revision: "published-one"});
    const current = await editionResponse(new Request("https://example.test/editions/current.json"), env);
    assert.equal(current.headers.get("cache-control"), "no-store");
    const pointer = await current.json();
    assert.deepEqual(pointer.schema, {major: 1, minor: 0});
    assert.deepEqual(pointer.editions, [later, first]);
    const verify = (id, fallback) => verifyMobilePublication("https://example.test", id, fallback,
      (url, options) => editionResponse(new Request(url, options), env));
    assert.deepEqual(await verify(later.id, [first.id]), {editions: [
      {id: later.id, sourceRevision: "published-two"}, {id: first.id, sourceRevision: "published-one"},
    ], packs: 2});
    let pointerFetches = 0;
    await assert.rejects(verifyMobilePublication("https://example.test", later.id, [first.id], (url, options) => {
      if (url.pathname.endsWith("/current.json") && ++pointerFetches === 2) {
        return Response.json({...pointer, editions: [first, later]}, {headers: {"Cache-Control": "no-store"}});
      }
      return editionResponse(new Request(url, options), env);
    }), /Edition pointer changed during verification/);
    await assert.rejects(verify(first.id, [later.id]), /Expected current edition/);
    await assert.rejects(verify(later.id, ["a".repeat(64)]), /Expected fallback edition/);
    const storedPack = join(path, "store", packUrl);
    const goodBytes = await readFile(storedPack);
    await writeFile(storedPack, Buffer.alloc(goodBytes.length, 32));
    await assert.rejects(verify(later.id, [first.id]), /Pack corrupt/);
    await writeFile(storedPack, goodBytes);
    const newest = await editionResponse(new Request("https://example.test/editions/" + later.url), env);
    assert.deepEqual((await newest.json()).schema, {major: 2, minor: 0});
    await store.put("current.json", Buffer.from(JSON.stringify({...pointer, schema: {major: 2, minor: 0}})));
    await publishEdition(staging, later.id, store);
    assert.deepEqual(await store.getPointer(), pointer);
    await publishEdition(staging, first.id, store);
    const rolledBack = await editionResponse(new Request("https://example.test/editions/current.json"), env);
    assert.deepEqual(await rolledBack.json(), {schema: pointer.schema, editions: [first, later]});
    assert.equal((await verify(first.id, [later.id])).packs, 2);
  } finally { await rm(path,{recursive:true,force:true}); }
});

test("a retained compatible edition survives repeated publications and remains available for rollback", async () => {
  const path = await mkdtemp(join(tmpdir(), "elise-retained-editions-"));
  try {
    const staging = join(path, "stage");
    const store = directoryStore(join(path, "store"));
    const compatible = await stageEdition(staging, "compatible", 1);
    await publishEdition(staging, compatible.id, store);
    for (let index = 0; index < 6; index++) {
      const published = await stageEdition(staging, "new-client-" + index, 2);
      const options = index === 0 ? {retain: [compatible.id]} : undefined;
      await publishEdition(staging, published.id, store, options);
      const pointer = await store.getPointer();
      assert.deepEqual(pointer.editions[0], published);
      assert.ok(pointer.editions.length <= 5);
      assert.deepEqual(pointer.editions.find(ref => ref.id === compatible.id), {...compatible, retained: true});
    }
    const before = await store.getPointer();
    const latest = before.editions[0].id;
    await assert.rejects(publishEdition(staging, latest, store, {retain: ["a".repeat(64)]}), /edition IDs/);
    await assert.rejects(publishEdition(staging, latest, store, {retain: before.editions.map(ref => ref.id)}), /at most four/);
    assert.deepEqual(await store.getPointer(), before);
    await publishEdition(staging, latest, store, {retain: []});
    assert.ok((await store.getPointer()).editions.every(ref => !ref.retained));
    const rolledForward = await stageEdition(staging, "new-client-final", 2);
    await publishEdition(staging, rolledForward.id, store);
    assert.ok((await store.getPointer()).editions.every(ref => ref.id !== compatible.id));
    await publishEdition(staging, compatible.id, store);
    assert.deepEqual((await store.getPointer()).editions[0], compatible);
  } finally {
    await rm(path, {recursive: true, force: true});
  }
});

test("R2 editions stay readable after Worker restart and the pointer can roll back", async () => {
  const bucketPath = await mkdtemp(join(tmpdir(), "elise-r2-fixture-"));
  const entry = await readFile(new URL("./editions.mjs", import.meta.url), "utf8");
  const start = () => new Miniflare({
    ...convertV4MiniflareOptions({
      name: "elise-edition-fixture",
      modules: true,
      script: entry + "\nexport default { fetch: editionResponse };",
      compatibilityDate: "2026-11-29",
      r2Buckets: {EDITIONS: "edition-fixture"},
    }),
    resourcePersistencePath: bucketPath,
  });
  let worker = start();
  try {
    let bucket = await worker.getR2Bucket("EDITIONS");
    const previous = "a".repeat(64) + "/manifest.json";
    const next = "b".repeat(64) + "/manifest.json";
    const pointer = path => JSON.stringify({schema: {major: 1, minor: 0}, editions: [
      {id: path.split("/")[0], url: path},
    ]});
    await bucket.put(previous, '{"edition":"previous"}');
    await bucket.put(next, '{"edition":"next"}');
    await bucket.put("current.json", pointer(next));
    await worker.dispose();
    worker = start();
    bucket = await worker.getR2Bucket("EDITIONS");
    assert.ok(await bucket.head("current.json"));
    const base = "http://localhost/editions/";
    const current = await worker.dispatchFetch(base + "current.json");
    assert.equal(current.status, 200, await current.clone().text());
    assert.equal(current.headers.get("Cache-Control"), "no-store");
    assert.equal((await current.json()).editions[0].url, next);
    const manifest = await worker.dispatchFetch(base + previous);
    assert.match(manifest.headers.get("Cache-Control"), /immutable/);
    assert.equal((await manifest.json()).edition, "previous");
    const head = await worker.dispatchFetch(base + previous, {method: "HEAD"});
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal(head.headers.get("ETag"), manifest.headers.get("ETag"));
    assert.equal(head.headers.get("Content-Length"), String('{"edition":"previous"}'.length));
    assert.equal((await worker.dispatchFetch(base + "unreviewed.json")).status, 404);
    await bucket.put("current.json", pointer(previous));
    const rolledBack = await worker.dispatchFetch(base + "current.json");
    assert.equal((await rolledBack.json()).editions[0].url, previous);
    assert.equal((await worker.dispatchFetch(base + next)).status, 200);
  } finally {
    await worker.dispose();
    await rm(bucketPath, {recursive: true, force: true});
  }
});

test("published mobile data and hosted reminder lookup use the same validated source and stop rows", async () => {
  const read = async path => JSON.parse(await readFile(join("dist",path)));
  const current = await read("editions/current.json");
  const manifest = await read("editions/" + current.editions[0].url);
  const {guide} = await read("editions/" + manifest.packs.sorting.url);
  const reminder = await read("reminder-data/release.json");
  assert.equal(manifest.source_revision, reminder.source_revision);
  assert.equal(guide.index_sha256, reminder.index_sha256);
  const browserGuide = await read("data/guide.json");
  assert.deepEqual(guide.clothing_bins, browserGuide.clothing_bins);
  assert.deepEqual(
    guide.areas.map(area => [area.id, area.clothing_bins_url, area.tracker_url]),
    browserGuide.areas.map(area => [area.id, area.clothing_bins_url, area.tracker_url]),
  );
  const region = await read("editions/" + manifest.packs["region-taipei"].url);
  const snapshot = await read("data/snapshots/taipei-stop-schedule.json");
  assert.deepEqual(region.snapshots.schedule.records, snapshot.records);
});

test("public links preserve context and association files only use configured signing identities", async () => {
  const fallback = webDestination(new Request("https://fixture.test/open/taipei/stop/tp-test?date=2026-12-04&stream=general&lang=en&token=secret"));
  assert.equal(fallback, "https://fixture.test/#trucks?area=taipei&stop=tp-test&date=2026-12-04&stream=general&lang=en");
  const dropOff = webDestination(new Request("https://fixture.test/open/taipei/facility/tp-dropoff?date=2026-12-04&stream=garbage&lang=en"));
  assert.equal(dropOff, "https://fixture.test/#trucks?area=taipei&facility=tp-dropoff&date=2026-12-04&stream=general&lang=en");
  const route = webDestination(new Request("https://fixture.test/open/taipei/route/tp-route?date=2026-12-04&stream=garbage&lang=en&district=信義區"));
  assert.equal(route, "https://fixture.test/#trucks?area=taipei&line=tp-route&date=2026-12-04&stream=general&lang=en&district=%E4%BF%A1%E7%BE%A9%E5%8D%80");
  const item = webDestination(new Request("https://fixture.test/open/taipei/item/bamboo-shoot-husk?date=2026-12-04&lang=zh-Hant-TW"));
  assert.equal(item, "https://fixture.test/#guide?area=taipei&item=bamboo-shoot-husk&date=2026-12-04&lang=zh-Hant-TW");
  assert.equal(webDestination(new Request("https://fixture.test/open/taipei/stop/%2fwrong")), null);
  assert.equal(associationResponse("/.well-known/apple-app-site-association", {}).status, 404);
  const aasa = associationResponse("/.well-known/apple-app-site-association", {ELISE_APPLE_TEAM_IDS:"AB01234567"});
  assert.deepEqual((await aasa.json()).applinks.details[0].appIDs, ["AB01234567.tw.elisewait.app"]);
});
