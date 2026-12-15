import assert from "node:assert/strict";
import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

for (const [size, split] of [["390,844", false], ["1366,768", true]]) {
    test(`unlisted items follow the selected municipality's decisions in both languages (${size})`, {timeout: 60000}, async () => {
        const report = await runBrowserAudit("unlisted-item-acceptance.mjs", "#guide?area=taipei&lang=en", undefined, "dist", size);
        assert.ok(report.passed);
        assert.equal(report.split, split);
    });
}
