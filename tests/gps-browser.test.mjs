import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the built tracker distinguishes fresh, stale, empty, interrupted and failed municipal reports", {timeout: 60000}, async () => {
  const result = await runBrowserAudit("gps-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result.hosts, [
    "newdatacenter.taichung.gov.tw", "newdatacenter.taichung.gov.tw",
    "openapi.kcg.gov.tw", "openapi.kcg.gov.tw"
  ]);
});
