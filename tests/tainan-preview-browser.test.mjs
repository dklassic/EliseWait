import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";
test("Tainan's North, Rende and Jiali trips show their independently assigned vehicles and stop order", async () => {
  assert.deepEqual(await runBrowserAudit("tainan-preview-acceptance.mjs", "#guide?area=taipei&lang=en"), {reads: 5});
});
