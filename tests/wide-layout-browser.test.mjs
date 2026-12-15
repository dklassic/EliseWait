import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("Guide, Places and Home retain selections through folding and resizing", {timeout: 60000}, async () => {
  const report = await runBrowserAudit("wide-layout-acceptance.mjs", "#home?area=taipei&lang=en", undefined, "dist", "1440,900");
  assert.deepEqual(report.languages, ["en", "zh-Hant-TW"]);
});
