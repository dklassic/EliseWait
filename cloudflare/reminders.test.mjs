import test from "node:test";
import assert from "node:assert/strict";
import {createECDH, randomBytes, hkdfSync, createDecipheriv} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir, readFile, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {bucket} from "./bucket.mjs";
import {scheduledSpot, nextOccurrence} from "./reminders.mjs";

test("a weekly reminder uses the released stop and Taiwan calendar, including exceptions", async () => {
  const rule = {area: "taipei", kind: "stop", stop: ""};
  const rows = JSON.parse(await readFile("dist/data/snapshots/taipei-stop-schedule.json"));
  const row = rows.records.find(r => r.time?.startsWith("18:") && !r.addr.includes("（"));
  rule.stop = row.id;
  const assets = {async fetch(url) {
    const data = await readFile("dist" + new URL(url).pathname);
    return new Response(data);
  }};
  const file = "dist/reminder-data/taipei/stop-" + bucket(row.id) + ".json";
  assert.ok(JSON.parse(await readFile(file)).some(r => r.id === row.id));
  const stamp = date => Date.parse(date + "T" + row.time + ":00+08:00") / 1000;
  assert.equal(await scheduledSpot(assets, rule, stamp("2026-12-03")), row.addr);
  assert.equal(await scheduledSpot(assets, rule, stamp("2026-02-17")), null);
  const first = stamp("2026-12-03");
  assert.equal(nextOccurrence({pickup: first, minutes: 5}, first + 2 * 604800), first + 3 * 604800);
});

const retired = ["moenv-Z21020001-2-1f2782304fbe", "moenv-Z21020001-3-a55a2644eb5a"];
const sibling = "moenv-Z20920001-8-bdf34989bc6b";

test("rebuilding reminder assets drops the two retired Beigan visits even when they share a shard", async t => {
  const dir = await mkdtemp(join(tmpdir(), "elise-reminder-index-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const data = join(dir, "dist/data");
  await mkdir(join(data, "snapshots"), {recursive:true});
  const source = "lienchiang-reviewed-stop-schedule";
  const guide = {areas:[{id:"lienchiang", schedule_source:source}], calendars:{lienchiang:{}}};
  await writeFile(join(data, "guide.json"), JSON.stringify(guide));
  const published = JSON.parse(await readFile("data/snapshots/" + source + ".json"));
  const rows = [sibling, ...retired].map(id => {
    const row = {...published.records.find(r => r.id === id)};
    assert.equal(row.id, id);
    delete row.time_basis;
    return row;
  });
  const snapshot = join(data, "snapshots", source + ".json");
  const build = () => execFileSync(process.execPath, [resolve("cloudflare/build-index.mjs")], {cwd:dir});
  const shard = id => join(dir, "dist/reminder-data/lienchiang", "stop-" + bucket(id) + ".json");
  await writeFile(snapshot, JSON.stringify({records:rows}));
  build();
  for (const id of retired) assert.ok(JSON.parse(await readFile(shard(id))).some(r => r.id === id));
  for (const row of rows.slice(1)) row.time_basis = "superseded";
  await writeFile(snapshot, JSON.stringify({records:rows}));
  build();
  assert.deepEqual(JSON.parse(await readFile(shard(retired[0]))).map(row => row.id), [sibling]);
  await assert.rejects(readFile(shard(retired[1])), {code:"ENOENT"});
  assert.equal(JSON.parse(await readFile(snapshot)).records.length, 3);
});

test("Worker disables estimates and APNs independently and still sends readable Web Push", {timeout: 45000}, async () => {
  const receiver = createECDH("prime256v1");
  const publicKey = receiver.generateKeys();
  const auth = randomBytes(16);
  const vapid = execFileSync(process.execPath, ["cloudflare/generate-vapid.mjs", "mailto:test@example.org"], {encoding: "utf8"});
  const fcm = JSON.stringify({project_id: "elise-test", client_email: "sender@example.org", private_key: "test config"});
  const received = [];
  const dir = await mkdtemp(join(tmpdir(), "elise-worker-"));
  const options = {
    modules: [
      {type: "ESModule", path: "test-entry.mjs", contents: `
        import worker, {PickupReminder as Sender} from "./bundle.mjs";
        export class PickupReminder extends Sender {
          // Seed an existing recurring reminder due now and run the actual alarm handler.
          async replay(job) {
            await this.ctx.storage.put("job", job);
            await this.alarm();
            return this.inspect();
          }
          async inspect() {
            return {job: await this.ctx.storage.get("job"), alarm: await this.ctx.storage.getAlarm()};
          }
        }
        export default {fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname === "/replay") return request.json().then(job =>
            env.REMINDERS.getByName(job.token).replay(job)).then(Response.json);
          if (url.pathname === "/inspect") return env.REMINDERS.getByName(url.searchParams.get("id")).inspect().then(Response.json);
          return worker.fetch(request, env);
        }};
      `},
      {type: "ESModule", path: "bundle.mjs", contents: await readFile("target/cloudflare-test/worker.js", "utf8")}
    ], compatibilityDate: "2026-11-29",
    durableObjects: {REMINDERS: {className: "PickupReminder", useSQLite: true}},
    resourcePersistencePath: dir, bindings: {VAPID: vapid, NATIVE_FCM: fcm, NATIVE_FLEET_AREAS: "kaohsiung,kaohsiung-estimates", NATIVE_APNS: JSON.stringify({environment: "sandbox",
      team_id: "ABCDEFGHIJ", key_id: "0123456789", topic: "tw.elisewait.app", private_key: "test config"})},
    serviceBindings: {ASSETS: request => {
      const path = new URL(request.url).pathname;
      if (path === "/reminder-data/lienchiang/calendar.json") return Response.json({calendars:{lienchiang:{}}});
      if (path === "/reminder-data/lienchiang/stop-" + bucket(sibling) + ".json") return Response.json([{id:sibling}]);
      return new Response(null, {status:404});
    }},
    outboundService: async req => {
      received.push({body: Buffer.from(await req.arrayBuffer()), headers: req.headers});
      return new Response(null, {status: 201});
    }
  };
  let mf = new Miniflare(convertV4MiniflareOptions(options));
  const base = "https://elise.test/api/reminders";
  const post = (suffix, data) => mf.dispatchFetch(base + suffix, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)});
  const capabilities = async () => (await mf.dispatchFetch("https://elise.test/api/native/v1/capabilities")).json();
  try {
    assert.deepEqual(await capabilities(), {version: 1, web_push: true, fleet: ["kaohsiung", "kaohsiung-estimates"], apns: true, fcm: true});
    const dropOff = await mf.dispatchFetch("https://elise.test/open/taipei/facility/fixture-dropoff?lang=en", {redirect: "manual"});
    assert.equal(dropOff.status, 302);
    assert.equal(dropOff.headers.get("location"), "https://elise.test/#trucks?area=taipei&facility=fixture-dropoff&lang=en");
    assert.equal((await (await mf.dispatchFetch(base + "/key")).json()).key, JSON.parse(vapid).publicKey);
    const r = {token: randomBytes(16).toString("hex"), pickup: Math.floor(Date.now()/1000) + 70,
      minutes: 1, english: true, spot: "測試站", weekly: null, subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/local-test",
        keys: {p256dh: publicKey.toString("base64url"), auth: auth.toString("base64url")}
      }};
    for (const id of retired) {
      const weekly = {area:"lienchiang",kind:"stop",stop:id};
      const token = randomBytes(16).toString("hex");
      assert.equal((await post("", {...r, token, weekly})).status, 422);
      const pickup = Math.floor(Date.now()/60000)*60;
      const checked = await (await mf.dispatchFetch("https://elise.test/replay", {
        method:"POST", body:JSON.stringify({...r, token, pickup, minutes:0, weekly}),
      })).json();
      assert.equal(checked.job.pickup, pickup + 604800);
      assert.equal(checked.alarm, checked.job.pickup * 1000);
    }
    assert.equal(received.length, 0);
    assert.equal((await post("", {...r, weekly: {area: "missing", kind: "stop", stop: "abc"}})).status, 422);
    assert.equal((await post("", r)).status, 200);
    const other = {...r, token: randomBytes(16).toString("hex")};
    assert.equal((await post("", other)).status, 200);
    assert.equal((await post("/cancel", other)).status, 200);
    await mf.dispose();
    const fleet = "kaohsiung";
    mf = new Miniflare(convertV4MiniflareOptions({...options, bindings: {...options.bindings, NATIVE_FLEET_AREAS: fleet}}));
    assert.deepEqual(await capabilities(), {version: 1, web_push: true, fleet: [fleet], apns: true, fcm: true});
    const retained = await (await mf.dispatchFetch("https://elise.test/inspect?id=" + r.token)).json();
    assert.equal(retained.alarm, (r.pickup - 60) * 1000);
    await mf.dispose();
    mf = new Miniflare(convertV4MiniflareOptions({...options, bindings: {VAPID: vapid, NATIVE_FCM: fcm, NATIVE_FLEET_AREAS: fleet}}));
    await mf.ready;
    assert.deepEqual(await capabilities(), {version: 1, web_push: true, fleet: [fleet], apns: false, fcm: true});
    const stored = await (await mf.dispatchFetch("https://elise.test/inspect?id=" + r.token)).json();
    assert.equal(stored.job.pickup, r.pickup);
    assert.equal(stored.alarm, (r.pickup - 60) * 1000);
    const cancelled = await (await mf.dispatchFetch("https://elise.test/inspect?id=" + other.token)).json();
    assert.equal(cancelled.alarm, null);
    for (let i = 0; !received.length && i < 120; i++) await delay(150);
    assert.equal(received.length, 1);
    const {body, headers} = received[0];
    assert.match(headers.get("authorization"), /^vapid t=/);
    assert.equal(headers.get("content-encoding"), "aes128gcm");
    const serverKey = body.subarray(21, 21 + body[20]);
    const derive = (secret, salt, info, bytes) => hkdfSync("sha256", secret, salt, info, bytes);
    const ikm = derive(receiver.computeSecret(serverKey), auth, Buffer.concat([Buffer.from("WebPush: info\0"), publicKey, serverKey]), 32);
    const key = derive(ikm, body.subarray(0,16), "Content-Encoding: aes128gcm\0", 16);
    const nonce = derive(ikm, body.subarray(0,16), "Content-Encoding: nonce\0", 12);
    const decrypt = createDecipheriv("aes-128-gcm", key, nonce);
    decrypt.setAuthTag(body.subarray(-16));
    const plaintext = Buffer.concat([decrypt.update(body.subarray(21 + body[20], -16)), decrypt.final()]);
    const message = JSON.parse(plaintext.subarray(0, plaintext.lastIndexOf(2)).toString());
    assert.equal(message.spot, r.spot);
    assert.equal(message.pickup, r.pickup);
    await delay(300);
    assert.equal(received.length, 1);
  } finally {
    await mf.dispose();
    await rm(dir, {recursive: true, force: true});
  }
});
