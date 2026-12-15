import assert from "node:assert/strict";
import test from "node:test";
import {createInstallationClass, messageFor, validateNativeJob} from "./native-reminders.mjs";
import {sendNative} from "./native-push.mjs";
import {scheduledSpot} from "./reminders.mjs";
import {bucket} from "./bucket.mjs";
import {readFile} from "node:fs/promises";

const id = "00000000-0000-4000-8000-000000000001";
const credential = "0".repeat(64);
const provider = {platform: "apns", token: "a".repeat(64)};
const environment = {NATIVE_APNS: JSON.stringify({team_id: "ABCDEFGHIJ", key_id: "0123456789", topic: "tw.elisewait.app",
  environment: "sandbox", private_key: "test config"})};

test("shared native reminder validation vectors", async () => {
  const cases = JSON.parse(await readFile("tests/fixtures/native-reminders.json"));
  for (const {now, job, status} of cases) assert.equal(validateNativeJob(job, now), status);
});

const fixture = JSON.parse(await readFile("tests/fixtures/native-reminder-schedule.json", "utf8"));

function installation(check, deliver) {
  let clock = fixture.now;
  const state = new Map();
  const storage = {
    get: async key => structuredClone(state.get(key)),
    put: async (key, value) => state.set(key, structuredClone(value)),
    delete: async key => (Array.isArray(key) ? key : [key]).forEach(key => state.delete(key)),
    list: async ({prefix, limit}) => new Map([...state.entries()].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
    setAlarm: async time => state.set("alarm", time / 1000),
    deleteAlarm: async () => state.delete("alarm"),
  };
  storage.transaction = async transaction => transaction(storage);
  const Base = class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } };
  const Class = createInstallationClass(Base, {
    scheduledSpot: (_, job, pickup) => Promise.resolve(check(job, pickup)),
    now: () => clock,
    dispatch: deliver,
  });
  const instance = new Class({storage, blockConcurrencyWhile: block => block()}, environment);
  const job = structuredClone(fixture.job);
  return {instance, job, state, advance: time => { clock = time; }};
}

for (const kind of ["stop", "facility"]) {
  test(`native job ownership, replay, revision conflict, cancellation and weekly suspension for ${kind}`, async () => {
    const sends = [];
    const rows = (kind === "facility" ? fixture.facility_snapshot : fixture.snapshot).records;
    const [row] = rows;
    const files = new Map([
      ["/reminder-data/taipei/calendar.json", fixture.guide],
      ["/reminder-data/taipei/" + kind + "-" + bucket(row.id) + ".json", rows],
    ]);
    const assets = {fetch: async url => {
      const payload = files.get(new URL(url).pathname);
      return payload ? Response.json(payload) : new Response(null, {status:404});
    }};
    const {instance, job: defaultJob, state, advance} = installation(
      (request, pickup) => scheduledSpot(assets, request, pickup),
      async (registration, payload) => { sends.push({registration, payload}); return "accepted"; }
    );
    const job = {...defaultJob, kind, stop: row.id};
    assert.equal((await instance.perform("register", credential, provider)).status, 200);
    assert.equal((await instance.perform("list", "b".repeat(64))).status, 401);
    const saved = await instance.perform("save", credential, job, id);
    assert.equal(saved.status, 200);
    assert.deepEqual(await instance.perform("save", credential, job, id), saved);
    assert.equal((await instance.perform("save", credential, {...job, request_id: id}, id)).body.error, "reminder_changed");
    assert.equal((await instance.perform("save", credential, {...job, request_id: id, revision: 1}, id)).body.revision, 2);
    for (const {pickup, next_pickup, sends: expected} of fixture.expected) {
      assert.equal(state.get("alarm"), pickup - job.minutes * 60);
      advance(state.get("alarm"));
      await instance.alarm();
      assert.equal(sends.length, expected);
      assert.equal(state.get("job:" + id).pickup, next_pickup);
    }
    assert.equal(sends[0].payload.spot, row.addr);
    assert.equal(sends[0].payload.occurrence, id + ":" + job.pickup);
    assert.equal(new URL(sends[0].payload.url).pathname, `/open/taipei/${kind}/${row.id}`);
    assert.equal((await instance.perform("cancel", credential, null, id)).status, 200);
    assert.equal((await instance.perform("cancel", credential, null, id)).status, 200);
    assert.equal(state.get("alarm"), undefined);
  });
}

test("native duplicate prevention distinguishes a replay, a second lead, and a conflicting edit", async () => {
  const {instance, job} = installation(() => "Stop address", async () => "accepted");
  await instance.perform("register", credential, provider);
  const save = (key, body) => instance.perform("save", credential, body, key);
  const second = crypto.randomUUID();
  const original = await save(id, job);
  assert.equal(original.status, 200);
  assert.deepEqual(await save(id, job), original);
  const duplicate = {status: 409, body: {error: "duplicate_reminder"}};
  assert.deepEqual(await save(second, {...job, request_id: crypto.randomUUID()}), duplicate);
  const other = {...job, minutes: 2, request_id: crypto.randomUUID()};
  assert.equal((await save(second, other)).status, 200);
  assert.deepEqual(await save(second, {...job, revision: 1, request_id: crypto.randomUUID()}), duplicate);
  const edit = {...other, revision: 1, language: "zh-Hant-TW", request_id: crypto.randomUUID()};
  const updated = await save(second, edit);
  assert.equal(updated.body.revision, 2);
  assert.deepEqual(await save(second, edit), updated);
  const list = (await instance.perform("list", credential)).body.reminders;
  assert.deepEqual(list.map(row => row.minutes).sort(), [2, 5]);
});

test("native invalid token, rotation, bounded retry, expiry and edited timetable", async () => {
  const sends = [];
  const {instance, job, state, advance} = installation(
    (job) => job.stop === "retired" ? null : "Stop address",
    async (registration) => { sends.push(registration.token); return sends.length === 1 ? "invalid-token" : "retry"; }
  );
  await instance.perform("register", credential, provider);
  assert.equal((await instance.perform("save", credential, {...job, stop: "retired"}, id)).body.error, "pickup_changed");
  await instance.perform("save", credential, {...job, weekly: false}, id);
  advance(state.get("alarm"));
  await instance.alarm();
  assert.equal((await instance.perform("list", credential)).body.registered, false);
  advance(state.get("alarm"));
  await instance.alarm();
  assert.equal(sends.length, 1);
  assert.ok(state.has("job:" + id), "an unavailable registration retains the retry window");
  await instance.perform("register", credential, {...provider, token: "b".repeat(64)});
  advance(state.get("alarm"));
  await instance.alarm();
  assert.deepEqual(sends, ["a".repeat(64), "b".repeat(64)]);
  advance(job.pickup + 60);
  await instance.alarm();
  assert.equal(state.has("job:" + id), false);
  assert.equal(sends.length, 2);
});

test("a stale invalid-token response preserves the refreshed registration and occurrence", {timeout: 5000}, async () => {
  const sending = Promise.withResolvers();
  const finishSend = Promise.withResolvers();
  const sends = [];
  const {instance, job, state, advance} = installation(() => "Stop address", (registration, payload) => {
    sends.push({token: registration.token, occurrence: payload.occurrence});
    if (sends.length !== 1) return "accepted";
    sending.resolve();
    return finishSend.promise;
  });
  const refreshed = "b".repeat(64);
  assert.equal((await instance.perform("register", credential, provider)).status, 200);
  assert.equal((await instance.perform("save", credential, {...job, weekly: false}, id)).status, 200);
  const due = state.get("alarm");
  advance(due);
  const alarm = instance.alarm();
  await sending.promise;
  try {
    assert.equal((await instance.perform("register", credential, {...provider, token: refreshed})).status, 200);
  } finally {
    finishSend.resolve("invalid-token");
    await alarm;
  }
  assert.equal((await instance.perform("list", credential)).body.registered, true);
  assert.equal(state.get("alarm"), due + 15);
  advance(state.get("alarm"));
  await instance.alarm();
  const occurrence = `${id}:${job.pickup}`;
  assert.deepEqual(sends, [{token: provider.token, occurrence}, {token: refreshed, occurrence}]);
  assert.deepEqual((await instance.perform("list", credential)).body, {registered: true, reminders: []});
});

test("simulated APNs sandbox and FCM HTTP v1 authenticate, carry stable destinations, and classify invalid tokens", async () => {
  const session = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"}, true, ["sign", "verify"]);
  const rsa = await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,
    publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"}, true, ["sign", "verify"]);
  const pem = async pair => "-----BEGIN PRIVATE KEY-----\n" +
    Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64") + "\n-----END PRIVATE KEY-----";
  const env = {NATIVE_APNS: JSON.stringify({...JSON.parse(environment.NATIVE_APNS), private_key: await pem(session)}),
    NATIVE_FCM: JSON.stringify({project_id:"elise-fixture",client_email:"fixture@example.test",private_key:await pem(rsa)})};
  const message = messageFor({id, kind: "stop", area: "taipei", stop: "published-visit", language: "en", pickup: 1800000600}, "Fixture");
  const requests = [];
  const diagnostics = [];
  const report = event => diagnostics.push(event);
  const fcm = {platform:"fcm",token:"fixture-fcm-token-value"};
  const sendAtFixtureTime = (registration, transport) => sendNative(registration, message, env, transport, 1800000000, report);
  const mock = async (url, options) => {
    requests.push({url, options});
    if (url.includes("oauth2")) return Response.json({access_token:"fixture-access-token",expires_in:3600});
    if (url.includes("sandbox")) return Response.json({reason:"Unregistered"},{status:410});
    return Response.json({error:{details:[{errorCode:"UNREGISTERED"}]}},{status:404});
  };
  assert.equal(await sendAtFixtureTime(provider, mock), "invalid-token");
  assert.equal(await sendAtFixtureTime(fcm, mock), "invalid-token");
  assert.equal(requests.length, 3);
  const apns = requests[0];
  assert.match(apns.url, /^https:\/\/api\.sandbox\.push\.apple\.com\//);
  assert.equal(apns.options.headers["apns-expiration"], String(message.expires));
  assert.equal(JSON.parse(apns.options.body).url, message.url);
  assert.equal(requests[2].options.headers.authorization, "bearer fixture-access-token");
  assert.equal(JSON.parse(requests[2].options.body).message.data.occurrence, message.occurrence);
  assert.equal(await sendNative(provider, message, env, mock, message.expires, report), "expired");
  assert.equal(await sendAtFixtureTime(provider, () => Response.json({private: message.url}, {status: 429})), "retry");
  assert.equal(await sendAtFixtureTime(provider, () => Response.json({private: provider.token}, {status: 403})), "retry");
  assert.equal(await sendAtFixtureTime(fcm, () => { throw Error(fcm.token); }), "retry");
  assert.equal(await sendAtFixtureTime(fcm, () => Response.json({private: message.occurrence}, {status: 503})), "retry");
  assert.equal(await sendAtFixtureTime(fcm, () => Response.json({private: fcm.token})), "accepted");
  assert.deepEqual(diagnostics, [
    {event: "native_push_delivery", provider: "apns", outcome: "invalid-token", reason: "invalid-token"},
    {event: "native_push_delivery", provider: "fcm", outcome: "invalid-token", reason: "invalid-token"},
    {event: "native_push_delivery", provider: "apns", outcome: "retry", reason: "rate-limited"},
    {event: "native_push_delivery", provider: "apns", outcome: "retry", reason: "authorization"},
    {event: "native_push_delivery", provider: "fcm", outcome: "retry", reason: "network"},
    {event: "native_push_delivery", provider: "fcm", outcome: "retry", reason: "provider-error"},
    {event: "native_push_delivery", provider: "fcm", outcome: "accepted", reason: "accepted"},
  ]);
  let time = message.expires - 1;
  const authOnly = [];
  const slowAuth = async (url, options) => {
    authOnly.push(url);
    time = message.expires;
    return mock(url, options);
  };
  const changed = {...env, NATIVE_FCM: JSON.stringify({...JSON.parse(env.NATIVE_FCM), project_id:"elise-rotation"})};
  assert.equal(await sendNative(fcm, message, changed, slowAuth, () => time, report), "expired");
  assert.deepEqual(authOnly, ["https://oauth2.googleapis.com/token"]);
});
