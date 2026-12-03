import assert from "node:assert/strict";
import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

test("unlisted items follow the selected municipality's decisions in both languages", {timeout: 60000}, async () => {
    const report = await runBrowserAudit("unlisted-item-acceptance.mjs", "#guide?area=taipei&lang=en");
    assert.ok(report.passed);
});
