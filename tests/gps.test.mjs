import assert from "node:assert/strict";
import {test} from "node:test";
import {createPoller, freshObservation, observations, permitted} from "../crates/trash-web/static/gps.js";

const start = Date.parse("2026-12-03T04:00:00Z");
const loopback = new URL("http://127.0.0.1:42019");
const deployed = new URL("https://guide.example.org/app/");
const taichung = {
  adapter: "taichung_positions", status: "test_origin_only", min_interval_seconds: 600,
  url: "https://taichung.example.org/cars", hosts: ["taichung.example.org"]
};
const kaohsiung = {
  adapter: "kaohsiung_positions", status: "test_origin_only", min_interval_seconds: 60,
  url: "https://kaohsiung.example.org/cars", hosts: ["kaohsiung.example.org"]
};
const tcRow = {lineid: "12", car: "TEST-1", time: "20261203T120000", location: "測試路", X: "120.69", Y: "24.15"};
const khRow = {linid: "34", car: "TEST-2", time: "2026-12-03T12:00:00", location: "測試街", x: "120.30", y: "22.63"};
const kh = (...data) => ({success: true, errorCode: 0, data});
const settle = () => new Promise(resolve => setImmediate(resolve));

// Each poller has an isolated tab, manual clock, and deferred publisher requests.
function tab(options) {
  const browser = new EventTarget();
  const document = Object.assign(new EventTarget(), {hidden: false});
  let time = start;
  let serial = 0;
  const timers = new Map();
  const requests = [];
  const updates = [];
  Object.assign(browser, {
    document, location: loopback, navigator: {onLine: true}, Date: {now: () => time},
    setTimeout(callback, delay) {
      const id = ++serial;
      timers.set(id, {callback, due: time + delay});
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, options) {
      return new Promise((resolve, reject) => {
        requests.push({url, options, resolve, reject});
        // Individual tests can resolve late or reject, as a browser would after abort.
      });
    }
  });
  const poller = createPoller(browser, options);
  return {
    browser, requests, updates,
    get latest() { return updates.at(-1); },
    attach(feed) { poller.attach(feed, value => updates.push(value)); },
    pause() { poller.pause(); },
    hidden(value) { document.hidden = value; document.dispatchEvent(new Event("visibilitychange")); },
    online(value) { browser.navigator.onLine = value; browser.dispatchEvent(new Event(value ? "online" : "offline")); },
    page(event) { browser.dispatchEvent(new Event(event)); },
    async answer(index, body, status = 200, headers) {
      requests[index].resolve(new Response(JSON.stringify(body), {status, headers}));
      await settle();
    },
    async advance(ms) {
      const end = time + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
        if (!next || next[1].due > end) break;
        const [id, {callback, due}] = next;
        timers.delete(id);
        time = due;
        callback();
        await settle();
      }
      time = end;
    }
  };
}

test("browser polling requires a known adapter, permitted HTTPS host, cadence and exact origin", () => {
  assert.ok(permitted(taichung, loopback));
  assert.ok(permitted(kaohsiung, new URL("http://[::1]:1234")));
  assert.equal(permitted(taichung, deployed), false);
  const verified = {...taichung, status: "verified", verified_origin: deployed.origin};
  assert.ok(permitted(verified, deployed));
  assert.equal(permitted(verified, loopback), false);
  assert.ok(permitted({...verified, allow_loopback: true}, loopback));
  assert.equal(permitted({...verified, allow_loopback: true}, new URL("http://127.0.0.1.example/")), false);
  assert.ok(permitted({...verified, verified_origin: deployed.origin + "/"}, deployed));
  assert.equal(permitted(verified, new URL("https://guide.example.org:3001/")), false);
  assert.equal(permitted(verified, new URL("https://guide.example.org.evil.test/")), false);
  assert.equal(permitted({...verified, verified_origin: deployed.href}, deployed), false);
  for (const variation of [
    {adapter: "unknown"}, {status: "blocked_origin"}, {url: "bad"}, {url: "http://taichung.example.org/cars"},
    {url: "https://user@taichung.example.org/cars"}, {hosts: []}, {min_interval_seconds: 0},
    {min_interval_seconds: -10}, {min_interval_seconds: "60"}, {status: "verified", verified_origin: "invalid"}
  ]) assert.equal(permitted({...taichung, ...variation}, loopback), false);
  const t = tab();
  t.attach({...taichung, status: "blocked_origin"});
  assert.equal(t.latest.status, "unavailable");
  assert.equal(t.requests.length, 0);
});

test("both observed municipal schemas parse Taiwan local time and keep the newest fix per plate", () => {
  const input = [
    {...tcRow, time: "20261203T115959"}, null, {...tcRow, X: "NaN"}, {...tcRow, car: " "}, tcRow,
    {...tcRow, car: "TEST-3", time: "2026-12-03T04:00:05Z"},
    {...tcRow, car: "TEST-4", time: "2026/12/03 12:00:01+0800"}
  ];
  const rows = observations(input, taichung.adapter);
  assert.deepEqual(rows.map(r => r.id), ["TEST-3", "TEST-4", "TEST-1"]);
  assert.deepEqual(rows[2], {id: "TEST-1", route: "12", address: "測試路", lat: 24.15, lon: 120.69, when: start});
  assert.deepEqual(observations(kh(khRow), kaohsiung.adapter), [
    {id: "TEST-2", route: "34", address: "測試街", lat: 22.63, lon: 120.3, when: start}
  ]);
  assert.equal(observations(kh({...khRow, time: "2026-12-03T04:00:00.123Z"}), kaohsiung.adapter)[0].when, start + 123);
  const conflicting = {...khRow, x: "120.31"};
  assert.deepEqual(observations(kh(khRow, conflicting), kaohsiung.adapter), []);
  assert.deepEqual(observations(kh(khRow, {...khRow, location: "另一條街"}), kaohsiung.adapter), []);
  const newer = {...conflicting, time: "2026-12-03T12:01:00"};
  assert.equal(observations(kh(khRow, conflicting, newer), kaohsiung.adapter)[0].when, start + 60000);
});

test("Tainan’s municipal envelope supports credentialless foreground polling on the tested origin", () => {
  const feed = { adapter: "tainan_positions", status: "test_origin_only", min_interval_seconds: 300,
    hosts: ["soa.tainan.gov.tw"], url: "https://soa.tainan.gov.tw/Api/Service/Get/2c8a70d5-06f2-4353-9e92-c40d33bcd969" };
  assert.ok(permitted(feed, loopback));
  assert.equal(permitted(feed, deployed), false);
  const row = {...khRow, x: "120.22", y: "22.99"};
  assert.deepEqual(observations(kh(row), feed.adapter), [
    {id: "TEST-2", route: "34", address: "測試街", lat: 22.99, lon: 120.22, when: start}
  ]);
  assert.throws(() => observations({...kh(row), success: false}, feed.adapter));
});

test("valid empty responses remain distinct from application errors and entirely malformed records", () => {
  assert.deepEqual(observations([], taichung.adapter), []);
  assert.deepEqual(observations(kh(), kaohsiung.adapter), []);
  for (const invalid of [null, [], {data: []}, {...kh(), success: false}, {...kh(), errorCode: 1}, kh({...khRow, x: ""}), kh({...khRow, x: ["120.3"]})])
    assert.throws(() => observations(invalid, kaohsiung.adapter));
  for (const invalid of [{data: []}, [null], [{...tcRow, time: "20260230T120000"}], [{...tcRow, time: "now"}],
    [{...tcRow, time: "2026-12-03T24:00:00"}], [{...tcRow, X: tcRow.Y, Y: tcRow.X}]])
    assert.throws(() => observations(invalid, taichung.adapter));
  assert.throws(() => observations([], "unknown"));
});

test("freshness uses observation age per city, including a bounded allowance for clock skew", () => {
  const fix = {when: start};
  assert.equal(freshObservation(fix, 60, start + 120000), true);
  assert.equal(freshObservation(fix, 60, start + 120001), false);
  assert.equal(freshObservation(fix, 600, start + 120001), true);
  assert.equal(freshObservation(fix, 60, start - 60000), true);
  assert.equal(freshObservation(fix, 60, start - 60001), false);
});

test("hiding during the first request aborts it and resumes exactly at the original deadline", async () => {
  const t = tab();
  t.attach(taichung);
  assert.equal(t.latest.status, "loading");
  t.attach(taichung);
  assert.equal(t.requests.length, 1);
  assert.equal(t.requests[0].options.signal.aborted, false);
  const options = t.requests[0].options;
  assert.deepEqual([options.credentials, options.mode, options.redirect, options.referrerPolicy, options.cache],
    ["omit", "cors", "error", "no-referrer", "no-store"]);
  t.hidden(true);
  assert.equal(options.signal.aborted, true);
  assert.equal(t.latest.status, "paused");
  t.hidden(false);
  assert.equal(t.latest.status, "paused"); // No request in flight.
  await t.answer(0, [tcRow]); // A late completion from the canceled request.
  assert.deepEqual(t.latest.rows, []);
  await t.advance(599999);
  assert.equal(t.requests.length, 1);
  await t.advance(1);
  assert.equal(t.requests.length, 2);
  await t.answer(1, [tcRow]);
  assert.equal(t.latest.status, "ok");
  assert.equal(t.latest.rows.length, 1);
});

test("switching cities drops the previous flight, retains independent deadlines and ignores late failures", async () => {
  const t = tab();
  t.attach(taichung);
  t.attach(kaohsiung);
  assert.equal(t.requests[0].options.signal.aborted, true);
  assert.equal(t.requests[1].url, kaohsiung.url);
  await t.answer(0, [], 429, {"Retry-After": "7200"});
  await t.answer(1, kh(khRow));
  assert.equal(t.latest.rows[0].route, "34");
  t.attach(taichung);
  assert.equal(t.latest.status, "paused");
  await t.advance(600000);
  assert.equal(t.requests.length, 3);
  assert.equal(t.requests[2].url, taichung.url);
  t.pause();
  assert.equal(t.requests[2].options.signal.aborted, true);
  t.online(false);
  t.online(true);
  await t.advance(600000);
  assert.equal(t.requests.length, 3);
});

test("offline, hidden and page-cache suspension suppress requests after deadlines", async () => {
  const t = tab();
  t.online(false);
  t.attach(kaohsiung);
  assert.equal(t.latest.status, "offline");
  await t.advance(120000);
  assert.equal(t.requests.length, 0);
  t.online(true);
  await t.answer(0, kh());
  assert.equal(t.latest.status, "ok");
  assert.deepEqual(t.latest.rows, []);
  t.page("pagehide");
  t.hidden(true);
  t.hidden(false);
  await t.advance(120000);
  assert.equal(t.requests.length, 1);
  t.page("pageshow");
  assert.equal(t.requests.length, 2);
  t.online(false);
  assert.equal(t.requests[1].options.signal.aborted, true);
  await t.advance(120000);
  t.hidden(true);
  t.online(true);
  assert.equal(t.requests.length, 2);
  t.hidden(false);
  assert.equal(t.requests.length, 3);
});

test("failed and rate-limited reads preserve prior observations until a successful empty snapshot", async () => {
  const t = tab();
  t.attach(kaohsiung);
  await t.answer(0, kh(khRow));
  assert.equal(t.latest.rows[0].when, start);
  await t.advance(60000);
  await t.answer(1, {}, 429, {"Retry-After": "300"});
  assert.equal(t.latest.status, "failed");
  assert.equal(t.latest.rows.length, 1);
  await t.advance(299999);
  assert.equal(t.requests.length, 2);
  t.hidden(true);
  t.hidden(false);
  await t.advance(1);
  await t.answer(2, kh());
  assert.equal(t.latest.status, "ok");
  assert.deepEqual(t.latest.rows, []);
  await t.advance(60000);
  await t.answer(3, {success: false, data: []});
  assert.equal(t.latest.status, "failed");
  await t.advance(119999);
  assert.equal(t.requests.length, 4);
  await t.advance(1);
  assert.equal(t.requests.length, 5);
});

test("a timed-out fetch backs off and an absolute Retry-After date also delays resumption", async () => {
  const t = tab();
  t.attach(kaohsiung);
  const request = t.requests[0];
  await t.advance(20000);
  assert.equal(request.options.signal.aborted, true);
  request.reject(new Error("timeout"));
  await settle();
  assert.equal(t.latest.status, "failed");
  await t.advance(119999);
  assert.equal(t.requests.length, 1);
  await t.advance(1);
  const deadline = new Date(start + 900000).toUTCString();
  await t.answer(1, {}, 503, {"Retry-After": deadline});
  await t.advance(759999);
  assert.equal(t.requests.length, 2);
  await t.advance(1);
  assert.equal(t.requests.length, 3);
});

test("a slow city-estimate body can finish after 20 seconds without repolling the city", async () => {
  const adapter = "kaohsiung_estimates";
  const t = tab({supported:new Set([adapter]), decode:payload => payload.data, timeoutMs:60_000});
  t.attach({...kaohsiung, adapter, min_interval_seconds:600});
  const body = Promise.withResolvers();
  t.requests[0].resolve({ok:true, headers:new Headers(), json:() => body.promise});
  await settle();
  await t.advance(38_000);
  assert.equal(t.requests[0].options.signal.aborted,false);
  body.resolve({data:["reviewed stop"]});
  await settle();
  assert.deepEqual(t.latest.rows,["reviewed stop"]);
  await t.advance(561_999);
  assert.equal(t.requests.length,1);
  await t.advance(1);
  assert.equal(t.requests.length,2);
  await t.advance(60_000);
  assert.equal(t.requests[1].options.signal.reason,"timeout");
});
