import assert from "node:assert/strict";
import test from "node:test";
import {canReadNewTaipeiRoute, newTaipeiObservation, reportedOnNewTaipeiLine} from "../crates/trash-web/static/new-taipei-live.js";

const date = "2026-12-04", now = Date.parse(date + "T12:57:15+08:00");
const stop = {lat: 25.0068, lon: 121.5227, time: "12:57"};
const fix = {plate: "TEST-RELAY", lat: stop.lat, lon: stop.lon, observed_at: date + "T12:57:04+08:00"};
const report = {retrieved_at: new Date(now).toISOString(), vehicles: [fix]};
test("relay requires the selected route and an enabled, exact origin", () => {
  const config = {status: "test_origin_only", routes: ["234078"], min_interval_seconds: 300};
  const prod = new URL("https://example.tw/"), loopback = new URL("http://127.0.0.1:8080");
  assert.ok(canReadNewTaipeiRoute(config, "234078", loopback));
  assert.ok(!canReadNewTaipeiRoute(config, "234078", prod));
  const verified = {...config, status: "verified", verified_origin: prod.origin};
  assert.ok(!canReadNewTaipeiRoute(verified, "234078", loopback));
  assert.ok(canReadNewTaipeiRoute({...verified, allow_loopback: true}, "234078", loopback));
  assert.ok(!canReadNewTaipeiRoute({...verified, allow_loopback: true}, "234078", new URL("https://other.tw")));
  assert.ok(!canReadNewTaipeiRoute(config, "234079", loopback));
  assert.ok(canReadNewTaipeiRoute({...config, status: "verified", verified_origin: prod.origin}, "234078", prod));
  assert.ok(!canReadNewTaipeiRoute({...config, status: "verified", verified_origin: "https://elsewhere.tw"}, "234078", prod));
});

test("a New Taipei fix needs a fresh route response, a unique vehicle and spatial and temporal agreement", () => {
  const show = (body, time = now, rows = [stop]) => newTaipeiObservation(body, date, rows, time);
  assert.equal(show(report).id, "TEST-RELAY");
  assert.equal(show(report, now + 300_000), null);
  assert.equal(show({...report, vehicles: [fix, {...fix, plate: "SECOND"}]}), null);
  assert.equal(show({...report, vehicles: [{...fix, observed_at: date + "T12:45:00+08:00"}]}), null);
  assert.equal(show({...report, vehicles: [{...fix, observed_at: date + "T13:00:00+08:00"}]}), null);
  assert.equal(show({...report, vehicles: [{...fix, lon: 121.40}]}), null);
  assert.equal(show(report, now, [{...stop, time: "13:30"}]), null);
});

test("selected pickup opens the exact line’s vehicles and visits, then the citywide fleet", async () => {
  const {runBrowserAudit} = await import("./browser-harness.mjs");
  const when = Date.parse("2026-12-04T18:57:00+08:00");
  const audit = await runBrowserAudit("new-taipei-fleet-acceptance.mjs", "#guide?area=taipei&lang=en", (req,res,path) => {
    if (path !== "/api/trucks/new-taipei/fleet") return false;
    const vehicles = [
      {id:"TEST-ONE",route:"234038",when,address:"民樂街",lat:25.01,lon:121.52},
      {id:"TEST-TWO",route:"234039",when,address:"234038",lat:25.00,lon:121.50},
    ];
    res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify({source:"new-taipei-truck-positions",vehicles}));
    return true;
  });
  assert.equal(audit.routes,2);
});

test("a route view at midnight uses fixes from the selected Taiwan service day", () => {
  const fix = {route:"234038",when:Date.parse("2026-12-04T23:59:59+08:00")};
  assert.equal(reportedOnNewTaipeiLine(fix,fix.route,"2026-12-05"),false);
  fix.when += 1000;
  assert.equal(reportedOnNewTaipeiLine(fix,fix.route,"2026-12-05"),true);
  assert.equal(reportedOnNewTaipeiLine(fix,"234039","2026-12-05"),false);
});
