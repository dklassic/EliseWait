import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {eligible, timetableQualifier} from "../crates/trash-web/static/stop-schedules.js";
import {stopMatches} from "../crates/trash-web/static/stop-preview.js";
import {state} from "../crates/trash-web/static/common.js";

const read = async path => JSON.parse(await readFile(path, "utf8"));
const edition = await read("data/reviewed-stops/kaohsiung.json");
const {records, reviewed_sources} = await read("data/snapshots/kaohsiung-gushan-stop-schedule.json");
const local = records.filter(r => r.reviewed_source);
const on = (row, date, material = "general") => !!eligible(row, date, material, []);
state.lang = "en";

test("Kaohsiung keeps district publications identifiable separately from the weekly city members", () => {
  assert.deepEqual(local, edition.records);
  assert.deepEqual(reviewed_sources, edition.sources);
  assert.equal(new Set(records.map(r => r.district)).size, 38);
  assert.ok(local.every(r => r.lat === null && r.lon === null && r.source_url === reviewed_sources[r.reviewed_source].url));
  assert.ok(!records.some(r => r.source_part === "107039-杉林區"));
  assert.ok(local.filter(r => r.district === "杉林區").every(r => r.route_order_known === false));
  const namasia = local.filter(r => r.district === "那瑪夏區");
  assert.equal(namasia.length, 11);
  assert.ok(namasia.every(r => r.visit_kind === "locality" && r.route_complete === false));
  assert.ok(namasia.every(r => !/出發|回收場|國中|國小|區公所|衛生所/.test(r.addr)));
  const monday = namasia.find(r => r.addr === "小梨山");
  assert.ok(on(monday, "2026-12-07") && !on(monday, "2026-12-09"));
});

test("district workbook preserves earliest fixed or curbside times and individual weekday blanks", () => {
  const rows = local.filter(r => r.district === "桃源區");
  assert.equal(rows.length, 104);
  assert.equal(rows.filter(r => r.visit_kind === "fixed").length, 17);
  assert.equal(rows.filter(r => on(r, "2026-12-09", "recycling")).length, 92);
  assert.ok(rows.every(r => on(r, "2026-12-07") && r.route_order_known === false));
  const court = rows.find(r => r.village === "梅山里" && r.addr === "籃球場");
  assert.ok(stopMatches(court, {stop: court.id, at: "07:00"}));
  assert.ok(!on(court, "2026-12-09"));
  assert.equal(timetableQualifier(court), "Earliest fixed-stop pickup");
  const office = rows.find(r => r.addr === "桃源區公所");
  assert.ok(stopMatches(office, {stop: office.id, at: "14:00"}));
});

test("Maolin selects just one whole-route window across both seasonal boundaries", () => {
  const season = local.filter(r => r.district === "茂林區");
  assert.equal(season.length, 2);
  assert.ok(season.every(r => r.visit_kind === "segment" && r.time_basis === "route_window" && r.route_order_known === false));
  for (const [date, expected] of [["2026-03-30","15:00"],["2026-04-01","16:00"],["2026-10-30","16:00"],["2026-11-02","15:00"]]) {
    assert.deepEqual(season.filter(r => on(r,date)).map(r => r.time), [expected]);
  }
  assert.ok(season.every(r => !on(r, "2026-12-06")));
  assert.ok(season.every(r => !on(r, "2026-12-04", "food")));
});


test("previous office workbook times resolve only to verified visits and sequences", () => {
  const row = {id: "khty-example", sequence: 4, time: "14:10", reviewed_source: "taoyuan-office",
    previous_visits: [{sequence: 4, time: "14:00"}, {sequence: 4, time: "14:05"}]};
  for (const at of ["14:00", "14:05", "14:10"]) assert.ok(stopMatches(row, {stop: row.id, at, seq: "4"}));
  assert.ok(!stopMatches(row, {stop: row.id, at: "14:00", seq: "5"}));
  assert.ok(!stopMatches(row, {stop: row.id, at: "14:07"}));
});
