import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

function timetable(_req, res, path) {
    if (!path.startsWith("/data/snapshots/")) return false;
    function stop(id, time, offset, extra = {}) {
        return {id, addr: "測試街 " + id, district: "信義區", route: "測試線", route_id: "test",
            lat: 25.033964 + offset, lon: 121.564472, time, days: {garbage: [1, 2]}, ...extra};
    }
    const records = {
        "/data/snapshots/taipei-stop-schedule.json": [
            stop("closest", "17:00", 0),
            stop("next", "13:00", 0.0003),
            stop("park", "16:00", 0.00005),
            stop("school", "17:20", 0.0001),
            stop("station", "18:00", 0.0002),
            stop("early-run", "12:20", 0.01),
            stop("library", "21:00", 0.01),
            stop("market", "22:00", 0.055),
            stop("monday-only", "12:30", 0.00015, {days: {garbage: [1]}}),
            stop("finished", "10:00", 0.00015),
            stop("other-district", "12:05", 0.02, {district: "大安區"}),
        ],
        "/data/snapshots/new-taipei-stop-schedule.json": [
            stop("market", "20:00", 0.05, {district: "板橋區"}),
        ],
    };
    res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify({records: records[path] || []}));
    return true;
}

test("the full timetable and tracker share municipal favorites with the four-stop home preview", async () => {
    const report = await runBrowserAudit("home-saved-stops-acceptance.mjs", "#trucks?area=taipei&lang=en&date=2026-12-07", timetable);
    assert.deepEqual(report.noPin, ["market", "library", "next", "park"]);
    assert.deepEqual(report.pinned, ["market", "library", "next", "closest"]);
    assert.deepEqual(report.ordinary, ["next", "closest", "park", "school"]);
});
