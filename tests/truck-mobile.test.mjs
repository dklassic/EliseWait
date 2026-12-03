import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("a narrow truck map opens before the list and offers stop actions directly", {timeout: 60000}, async t => {
    const report = await runBrowserAudit("truck-mobile-acceptance.mjs", "#guide?area=taipei&lang=en");
    assert.equal(report.width, 390);
    assert.ok(report.mappedStops > 20);
    t.diagnostic(JSON.stringify(report));
});
