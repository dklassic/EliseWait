import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("Taichung pickup shows the assigned vehicle near a verified address and expires the sighting", async () => {
  const report = await runBrowserAudit("taichung-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(report, {reads: 1, id: "taichung-c09ba17da90a3c587598-1356-1359"});
});
