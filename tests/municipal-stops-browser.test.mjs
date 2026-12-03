import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("municipal stop maps distinguish dated material pickups, visits and undated stops", {timeout: 60000}, async t => {
    const report = await runBrowserAudit("municipal-stops-acceptance.mjs", "#trucks?area=tainan&lang=en&date=2026-07-07");
    assert.deepEqual(report.annanRecycling, [2, 4, 6]);
    assert.ok(report.yilanVisits > 0 && report.keelungStops > 0);
    assert.ok(report.keelungBlankDays > 0 && report.keelungBlankDays < report.keelungStops);
    t.diagnostic(JSON.stringify(report));
});
