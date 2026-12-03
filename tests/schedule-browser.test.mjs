import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the bilingual collection agenda preserves Taiwan dates, local schedules and navigation", {timeout: 60000}, async () => {
    const report = await runBrowserAudit("schedule-acceptance.mjs", "#home?area=taipei&lang=en");
    assert.equal(report.days, 59);
    assert.deepEqual(report.widths, [320, 390, 800]);
});
