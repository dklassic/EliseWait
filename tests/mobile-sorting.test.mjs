import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("browser baseline agrees with the native sorting vectors", async () => {
  const expected = JSON.parse(await readFile("crates/trash-mobile/tests/fixtures/sorting.json", "utf8"));
  const {fixture} = await runBrowserAudit("mobile-sorting-acceptance.mjs", "#guide?area=taipei");
  assert.deepEqual(fixture, expected);
});
