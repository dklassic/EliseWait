import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {countyRoutePicker} from "../crates/trash-web/static/pickup-services.js";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const area = read("dist/data/guide.json").areas.find(a => a.id === "lienchiang");
const report = read("dist/data/truck-coverage.json").areas.find(a => a.id === area.id);
const rows = read("dist/data/snapshots/lienchiang-reviewed-stop-schedule.json").records;
const fri = "2026-12-04";
const show = (row, stream = "general", date = fri, now = date) => countyRoutePicker(area, row, stream, date, now);
const find = name => rows.find(row => row.addr === name);

test("Nangan’s 23 weekday garbage pickups open the matched mountain or coastal truck map", () => {
  assert.deepEqual(report.official_route_status_pages.map(s => [s.picker_label, s.weekdays, s.visits]), [
    ["垃圾車(平日夜間山線)", [1, 2, 3, 4, 5], 17], ["垃圾車(平日夜間海線)", [1, 2, 3, 4, 5], 6]
  ]);
  assert.equal(rows.filter(row => show(row)).length, 23);
  for (const [name, time, menu] of [["仁愛廣場","19:05","垃圾車(平日夜間山線)"], ["介壽公車總站","20:10","垃圾車(平日夜間海線)"]]) {
    const row = find(name);
    assert.equal(row.time, time);
    const html = show(row);
    for (const text of ["https://www.gup.com.tw/garbageMap/", "連江縣", "南竿鄉", menu, name, time, "車輛位置"]) {
      assert.ok(html.includes(text), text);
    }
  }
  assert.equal(report.capabilities.stop_gps.visits, 0);
  assert.equal(report.capabilities.city_estimate.visits, 0);
});

test("Beigan departures, unassigned recycling routes and Nangan’s separate Saturday service keep the ordinary lookup", () => {
  for (const row of rows.filter(r => r.district === "北竿鄉")) assert.equal(show(row), "");
  assert.equal(find("上村").time, "19:33");
  for (const name of ["介壽村獅子市場", "垃圾場", "兩棲連"]) assert.equal(show(find(name)), "");
  const stop = find("介壽公車總站");
  for (const stream of ["recycling", "food", ""]) assert.equal(show(stop, stream), "");
  assert.ok(stop.days.garbage.includes(6));
  for (const day of ["2026-12-05", "2026-12-06"]) assert.equal(show(stop, "general", day), "");
  assert.equal(show(stop, "general", fri, "2026-12-07"), "");
  for (const change of [{district:"北竿鄉"}, {route:"平日夜間山線"}, {id:"another"}, {source_url:""}]) {
    assert.equal(show({...stop, ...change}), "");
  }
});
