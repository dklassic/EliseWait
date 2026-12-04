import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("residents can search clothing bins and find the nearest mapped placement", {timeout: 60000}, async t => {
    const report = await runBrowserAudit("clothing-bins-acceptance.mjs", "#guide?area=taipei&lang=en");
    assert.ok(report.listed >= report.mapped && report.mapped > 0);
    t.diagnostic(JSON.stringify(report));
});
