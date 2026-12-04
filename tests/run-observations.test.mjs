import assert from "node:assert/strict";
import test from "node:test";
import {recentPositions} from "../crates/trash-web/static/run-observations.js";

test("recent positions are bounded, dated, and reset on lost or conflicting assignments", () => {
  const initial = {id: "A", route: "R1", lat: 22.65, lon: 120.28, when: 10000000};
  const fixes = Array.from({length: 6}, (_, i) => ({...initial, lat: initial.lat + 0.0002 * i, when: initial.when + 60000 * i}));
  const history = fixes.reduce((previous, fix) => recentPositions(previous, fix, 60), []);
  const latest = fixes.at(-1);
  assert.deepEqual(history, fixes.slice(-4));
  assert.equal(recentPositions(history, {...latest}, 60), history);
  for (const change of [{id: "B"}, {route: "R2"}, {when: initial.when}, {when: latest.when + 300000}, {lon: 119}]) {
    const other = {...latest, ...change};
    assert.deepEqual(recentPositions(history, other, 60), [other]);
  }
  assert.deepEqual(recentPositions(history, null, 60), []);
});
