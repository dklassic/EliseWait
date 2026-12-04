import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";
test("Tainan previews distinguish reviewed stop order and current Xinying vehicle positions", async () => {
  assert.deepEqual(await runBrowserAudit("tainan-preview-acceptance.mjs", "#guide?area=taipei&lang=en"), {reads: 7});
});
