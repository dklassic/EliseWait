import test from "node:test";
import assert from "node:assert/strict";
import { awaitingFirstDeployment } from "../scripts/weekly_recycling_browser.mjs";

test("only an initial pre-catalog release qualifies as pending deployment", () => {
  const deployed = {revision:"abc123", areas:[{id:"new-taipei", item_catalog:"data/new-taipei-items.json"}]};
  const previous = {revision:"abc000", areas:[{id:"new-taipei"}]};
  const pending = {status:"pending_deployment", pending_since:"2026-12-04T10:00:00Z"};
  const checks = {first:pending, second:pending};
  const now = Date.parse("2026-12-04T11:00:00Z");
  assert.equal(awaitingFirstDeployment(deployed, checks, null, now), false);
  assert.equal(awaitingFirstDeployment(previous, checks, null, now), true);
  assert.throws(() => awaitingFirstDeployment(previous, checks, "2026-12-03", now), /missing/);
  assert.throws(() => awaitingFirstDeployment(previous, checks, null, now + 7 * 86400000), /missing/);
  assert.throws(() => awaitingFirstDeployment(previous, {first:{...pending,verified_deployment:true}, second:pending}, null, now), /missing/);
  assert.throws(() => awaitingFirstDeployment({areas:[]}, checks, null, now), /version/);
});
