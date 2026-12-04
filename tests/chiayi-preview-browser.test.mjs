import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("a verified Chiayi street sighting can show the truck on an otherwise unpinned route", async () => {
  const result = await runBrowserAudit("chiayi-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {reads:1, id:"moenv-II20027-1-b78f44597f76"});
});
