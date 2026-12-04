import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the selected Gushan pickup follows a service-specific vehicle and city window at separate feed cadences", async () => {
  const result = await runBrowserAudit("gushan-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {gpsReads: 2, estimateReads: 1});
});

test("a Xiaogang resident can open the field-verified city estimate and truck at their selected fixed stop", async () => {
  const result = await runBrowserAudit("xiaogang-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {reads: 2, stop: "kaohsiung-64656a1ca102b5f69542"});
});
