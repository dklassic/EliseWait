import test from "node:test";
import assert from "node:assert/strict";
import {createECDH, randomBytes, hkdfSync, createDecipheriv} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFile, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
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

test("Worker persists an alarm through restart, cancels another and sends readable Web Push", {timeout: 45000}, async () => {
  const receiver = createECDH("prime256v1");
  const publicKey = receiver.generateKeys();
  const auth = randomBytes(16);
  const vapid = execFileSync(process.execPath, ["cloudflare/generate-vapid.mjs", "mailto:test@example.org"], {encoding: "utf8"});
  const received = [];
  const dir = await mkdtemp(join(tmpdir(), "elise-worker-"));
  const options = {
    modules: [
      {type: "ESModule", path: "test-entry.mjs", contents: `
        import worker, {PickupReminder as Sender} from "./bundle.mjs";
        export class PickupReminder extends Sender {
          async inspect() {
            return {job: await this.ctx.storage.get("job"), alarm: await this.ctx.storage.getAlarm()};
          }
        }
        export default {fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname === "/inspect") return env.REMINDERS.getByName(url.searchParams.get("id")).inspect().then(Response.json);
          return worker.fetch(request, env);
        }};
      `},
      {type: "ESModule", path: "bundle.mjs", contents: await readFile("target/cloudflare-test/worker.js", "utf8")}
    ], compatibilityDate: "2026-11-29",
    durableObjects: {REMINDERS: {className: "PickupReminder", useSQLite: true}},
    resourcePersistencePath: dir, bindings: {VAPID: vapid},
    serviceBindings: {ASSETS: () => new Response(null, {status: 404})},
    outboundService: async req => {
      received.push({body: Buffer.from(await req.arrayBuffer()), headers: req.headers});
      return new Response(null, {status: 201});
    }
  };
  let mf = new Miniflare(convertV4MiniflareOptions(options));
  const base = "https://elise.test/api/reminders";
  const post = (suffix, data) => mf.dispatchFetch(base + suffix, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)});
  try {
    assert.equal((await (await mf.dispatchFetch(base + "/key")).json()).key, JSON.parse(vapid).publicKey);
    const r = {token: randomBytes(16).toString("hex"), pickup: Math.floor(Date.now()/1000) + 66,
      minutes: 1, english: true, spot: "測試站", weekly: null, subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/local-test",
        keys: {p256dh: publicKey.toString("base64url"), auth: auth.toString("base64url")}
      }};
    assert.equal((await post("", {...r, weekly: {area: "missing", kind: "stop", stop: "abc"}})).status, 422);
    assert.equal((await post("", r)).status, 200);
    const other = {...r, token: randomBytes(16).toString("hex")};
    assert.equal((await post("", other)).status, 200);
    assert.equal((await post("/cancel", other)).status, 200);
    await mf.dispose();
    mf = new Miniflare(convertV4MiniflareOptions(options));
    await mf.ready;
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
