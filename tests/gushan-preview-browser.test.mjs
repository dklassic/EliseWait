import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the selected Gushan pickup follows a service-specific vehicle and city window at separate feed cadences", async () => {
  const result = await runBrowserAudit("gushan-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {gpsReads: 2, estimateReads: 1});
});
