import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";
test("Tainan's first-trip pickup shows only the matching truck and first-trip stop order", async () => {
  assert.deepEqual(await runBrowserAudit("tainan-preview-acceptance.mjs", "#guide?area=taipei&lang=en"), {reads: 2});
});
