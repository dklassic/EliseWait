import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("island pickup previews use the published street side, municipal source and confirmed service day", async () => {
  const result = await runBrowserAudit("island-pickup-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.ok(result.kinmen >= 415 && result.lienchiang >= 79 && result.mapped >= 47);
});
