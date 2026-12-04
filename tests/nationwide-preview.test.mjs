import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("residents can open a sourced stop and official pickup service in all 22 municipalities", async t => {
  const result = await runBrowserAudit("nationwide-preview-acceptance.mjs", "#trucks?area=taipei&lang=en");
  assert.equal(result.visited, 22);
  assert.ok(result.scoped > 0 && result.operators > 0);
  assert.equal(result.providerTowns, 125);
  assert.equal(result.cleanbusTowns, 11);
  t.diagnostic(JSON.stringify(result));
});
