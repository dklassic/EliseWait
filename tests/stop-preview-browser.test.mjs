import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("a shareable pickup preview follows an exact visit through material, date and connection changes", async () => {
  const report = await runBrowserAudit("stop-preview-acceptance.mjs", "#trucks?area=new-taipei&lang=en");
  assert.deepEqual(report, {stop: "248003-50", sequence: 50, time: "15:33"});
});

test("address-only and reviewed stops remain accessible at their published scope", async () => {
  const report = await runBrowserAudit("address-stop-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.ok(report.hsinchu && report.taichung && report.reviewed && report.puzi);
});

test("the New Taipei preview shows schedule-order progress after two distinct matching route observations", async () => {
  let requests = 0;
  function relay(_req, res, path) {
    if (!path.startsWith("/api/trucks/")) return false;
    assert.equal(path, "/api/trucks/new-taipei/234078");
    const fixes = [
      {retrieved_at: "2026-12-04T04:57:12Z", observed_at: "2026-12-04T12:57:04+08:00",
        lat: 25.0067953000859, lon: 121.522682142651},
      {retrieved_at: "2026-12-04T05:02:12Z", observed_at: "2026-12-04T13:02:04+08:00",
        lat: 25.0058685347812, lon: 121.521455072998},
    ];
    const {retrieved_at, ...fix} = fixes[requests++];
    res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify({
      source: "new-taipei-truck-positions", route_id: "234078", retrieved_at,
      vehicles: [{plate: "TEST-RELAY", ...fix}],
    }));
    return true;
  }
  const report = await runBrowserAudit("new-taipei-preview-acceptance.mjs", "#guide?area=taipei&lang=en", relay);
  assert.ok(report.linked);
  assert.equal(requests, 2);
});

for (const warm of [false, true]) test(warm
  ? "opening a reviewed route shows confirmed progress from two shared city readings in one request"
  : "a newly reviewed Friday route replays two recorded city positions in its selected-stop preview", async () => {
  const route = "231013", target = "231013-30";
  // Device locations and timestamps are from the 4 December afternoon review.
  // The fixture substitutes the plate label and replays the receipt clock.
  const fixes = [
    {retrieved_at: "2026-12-04T07:16:44.567+00:00", observed_at: "2026-12-04T15:15:25+08:00",
      lat: 24.9492566666667, lon: 121.529448333333},
    {retrieved_at: "2026-12-04T07:21:46.736+00:00", observed_at: "2026-12-04T15:21:05+08:00",
      lat: 24.9481816666667, lon: 121.529391666667},
  ];
  const unexpected = [];
  let requests = 0;
  function relay(_req, res, path) {
    const send = body => res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(body));
    if (path === "/__case") {
      send({date: "2026-12-04", target, warm, remaining: 2, receipts: fixes.map(row => row.retrieved_at)});
      return true;
    }
    if (!path.startsWith("/api/trucks/")) return false;
    if (path !== "/api/trucks/new-taipei/" + route) {
      unexpected.push(path);
      res.writeHead(404).end();
      return true;
    }
    const report = ({retrieved_at, ...fix}) => ({source: "new-taipei-truck-positions", route_id: route,
      retrieved_at, state: "reporting", vehicles: [{plate: "FIELD-REPLAY", ...fix}]});
    const next = report(fixes[Number(warm) + requests++]);
    if (warm) next.previous_report = report(fixes[0]);
    send(next);
    return true;
  }
  assert.deepEqual(await runBrowserAudit("new-taipei-afternoon-acceptance.mjs", "#guide?area=taipei&lang=en", relay), {linked: true});
  assert.deepEqual(unexpected, []);
  assert.equal(requests, warm ? 1 : 2);
});
