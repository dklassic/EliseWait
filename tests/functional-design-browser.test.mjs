import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("Home, Guide and Places keep the selected pickup, date and filters", {timeout: 60000}, async t => {
  const result = await runBrowserAudit("functional-design-acceptance.mjs", "#home?area=taipei&lang=en");
  assert.ok(result.count > 0);
  assert.equal(result.radius, 800);
  t.diagnostic(JSON.stringify(result));
});
