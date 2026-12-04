import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {eligible} from "../crates/trash-web/static/stop-schedules.js";

const {records} = JSON.parse(await readFile("data/snapshots/chiayi-city-reviewed-stop-schedule.json", "utf8"));
const visits = (route, sequence) => records.filter(row => row.route_id === route && row.sequence === sequence);
const windows = (rows, date, material) => rows.filter(row => eligible(row, date, material, []))
  .map(row => [row.time, row.end_time]).sort();

test("Chiayi uses the resident’s civil date for night garbage and recycling windows", () => {
  const park = visits("II10037", 1);
  assert.deepEqual(windows(park, "2026-12-04", "recycling"), [["22:30", "24:00"]]);
  assert.deepEqual(windows(park, "2026-12-05", "recycling"), [["00:00", "01:30"]]);
  assert.deepEqual(windows(park, "2026-12-06", "general"), [["00:00", "03:00"], ["22:30", "24:00"]]);
  assert.deepEqual(windows(visits("II10037", 2), "2026-12-06", "general"), [["03:45", "05:20"]]);
  assert.deepEqual(windows(visits("II10037", 2), "2026-12-04", "recycling"), []);
  assert.ok(park.every(row => row.window_source_url.includes("954686")));
});

test("city fixed-site windows, route 43 and individual stop weekday notes qualify each material", () => {
  const wenya = visits("II20003", 21);
  assert.deepEqual(windows(wenya, "2026-12-07", "general"), [["17:50", "18:00"]]);
  assert.deepEqual(windows(wenya, "2026-12-04", "general"), [["17:45", "18:00"]]);
  assert.deepEqual(windows(wenya, "2026-12-04", "recycling"), []);
  const fourDays = records.filter(row => row.route_id === "II10036");
  assert.equal(fourDays.length, 37);
  assert.ok(fourDays.every(row => eligible(row, "2026-12-07", "recycling", [])));
  assert.ok(fourDays.every(row => !eligible(row, "2026-12-05", "recycling", [])));
  const [limited] = visits("II20033", 4);
  assert.deepEqual(limited.days.garbage, [1, 5]);
  assert.deepEqual(limited.days.recycling, [1]);
  assert.deepEqual(records.filter(row => row.route === "PM11062路線").map(row => row.time), ["17:45"]);
  assert.equal(visits("II20021", 18).length, 0);
  assert.equal(visits("II10037", 3).length, 0);
});
