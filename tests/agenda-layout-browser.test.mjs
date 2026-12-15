import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("Agenda and nearby pickups keep date order, controls and edits through layout changes", {timeout: 60000}, async () => {
  const report = await runBrowserAudit("agenda-layout-acceptance.mjs", "#schedule?area=taipei&lang=en",
    undefined, "dist", "1366,900");
  assert.deepEqual(report.daysAcross, [3, 2, 1, 1]);
  assert.deepEqual(report.visitsAcross, [2, 2, 1, 1]);
});
