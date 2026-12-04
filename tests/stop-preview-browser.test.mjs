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

test("the New Taipei preview consumes a fresh active-route report on loopback without inventing ETA", async () => {
  let requests = 0;
  function relay(_req, res, path) {
    if (!path.startsWith("/api/trucks/")) return false;
    assert.equal(path, "/api/trucks/new-taipei/234078");
    requests++;
    res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify({
      source: "new-taipei-truck-positions", route_id: "234078", retrieved_at: "2026-12-04T04:57:12Z",
      vehicles: [{plate: "TEST-RELAY", observed_at: "2026-12-04T12:57:04+08:00",
        lat: 25.0067953000859, lon: 121.522682142651}],
    }));
    return true;
  }
  const report = await runBrowserAudit("new-taipei-preview-acceptance.mjs", "#guide?area=taipei&lang=en", relay);
  assert.ok(report.linked);
  assert.equal(requests, 1);
});
