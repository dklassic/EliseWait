import assert from "node:assert/strict";
import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

test("city catalogs give residents the correct handoff by city, item and township", async () => {
  const result = await runBrowserAudit("municipal-directory-acceptance.mjs",
    "#guide?area=changhua&lang=zh-Hant-TW&date=2026-12-04&query=行李箱");
  assert.equal(result.checked, true);
});
