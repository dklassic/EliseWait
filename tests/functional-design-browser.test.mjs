import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

for (const [size, layout] of [["390,844", "stacked"], ["1366,768", "columns"]]) {
  test(`Home, Guide and Places keep the selected pickup, date and filters (${layout})`, {timeout: 60000}, async t => {
    const result = await runBrowserAudit("functional-design-acceptance.mjs", "#home?area=taipei&lang=en",
      undefined, "dist", size);
    assert.equal(result.layout, layout);
    assert.ok(result.count > 0);
    assert.equal(result.radius, 800);
    t.diagnostic(JSON.stringify(result));
  });
}
