import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("shared WASM agenda and boundaries agree with the web reference", async t => {
  const {vectors} = await runBrowserAudit("native-calendar-acceptance.mjs", "#schedule?area=taipei");
  assert.ok(vectors >= 132);
  t.diagnostic(`${vectors} agenda and locality cases`);
});
