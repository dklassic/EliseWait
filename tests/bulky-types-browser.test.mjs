import assert from "node:assert/strict";
import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

test("bulky item guidance respects item, language and township", { timeout: 60000 }, async () => {
  const report = await runBrowserAudit("bulky-types-acceptance.mjs", "#bulky?area=taipei&lang=en&category=suitcases");
  assert.equal(report.passed, true);
});
