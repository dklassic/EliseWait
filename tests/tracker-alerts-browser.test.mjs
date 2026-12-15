import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

function timetable(_request, response, path) {
  let body;
  if (path === "/api/reminders/key") body = {key: "AQ"};
  else if (path === "/data/snapshots/taipei-stop-schedule.json") {
    const stop = {addr: "測試街", district: "信義區", route: "測試線", route_id: "fixture", sequence: 1,
      lat: 25.033964, lon: 121.564472, days: {garbage: [1, 2, 4, 5, 6]}};
    body = {records: [
      {...stop, time: "18:00", id: "early"},
      {...stop, time: "18:30", id: "late", route_id: "other"},
    ]};
  } else return false;
  response.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(body));
  return true;
}

for (const lang of ["en", "zh-Hant-TW"]) {
  test(`foreground alerts follow the visit into stop detail and push uses the selected pickup in ${lang}`, async () => {
    const report = await runBrowserAudit("tracker-alerts-acceptance.mjs",
      `#trucks?area=taipei&lang=${lang}&date=2026-12-15`, timetable);
    assert.equal(report.time, "18:30");
    assert.equal(report.alerts, 1);
  });
}
