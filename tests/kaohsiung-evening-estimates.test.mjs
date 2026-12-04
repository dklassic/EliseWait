import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {distance} from "../crates/trash-web/static/stop-schedules.js";
import {exclusiveCityWindow, indexGushanEstimates, scopedCityEstimate} from "../crates/trash-web/static/gushan-live.js";

const {scopes} = JSON.parse(await readFile("data/stop-estimate-reviews/kaohsiung.json"));
const {records} = JSON.parse(await readFile("data/snapshots/kaohsiung-gushan-stop-schedule.json"));
const scope = scopes.find(s => s.route === "北鳳山區-十-1" && s.stream === "recycling");
const stop = records.find(s => s.id === "kaohsiung-9673cb29474afb3c06e3");

test("Friday recycling uses the exact 54 North Fengshan pickup keys in every reviewed city publication", () => {
  assert.equal(scope.plate, "KEM-2321");
  assert.equal(scope.visits.length, 54);
  assert.deepEqual(new Set(scope.visits), new Set(Object.keys(scope.city_windows)));
  for (const id of scope.visits) {
    const visit = records.find(s => s.id === id);
    assert.equal(visit.source_part, "107046-北鳳山區");
    assert.ok(visit.days.recycling.includes(5));
    assert.equal(scope.city_windows[id].length, scope.capture.city_files.length);
    assert.equal(scopedCityEstimate([scope], visit, "2026-12-04", "recycling"), scope);
    assert.equal(scopedCityEstimate([scope], visit, "2026-12-08", "recycling"), undefined);
    assert.equal(scopedCityEstimate([scope], visit, "2026-12-04", "general"), undefined);
  }
  const remaining = records.filter(s => s.route_id === scope.route && !scope.visits.includes(s.id));
  assert.ok(remaining.length > 0);
  assert.ok(remaining.every(s => !scopedCityEstimate([scope], s, "2026-12-04", "recycling")));
});

test("the archived KEM-2321 device fix independently corroborates the named 17:34 service", () => {
  // District CSV 107046 row 154, 17:32:14 city download and 17:35:12 GPS download.
  const municipal = {area:"鳳山區", village:"曹公里", car_licence:"KEM-2321", trips_name:"1",
    area_name:"十", caption:"曹公路85號", today_s:"17:34", today_e:"17:35",
    estime_s:"17:33", estime_e:"17:34", task:"資收"};
  const fleet = {car:"KEM-2321", time:"2026-12-04T17:34:27", x:"120.35749", y:"22.62977"};
  const anchor = scope.anchors.find(a => a.stop === stop.id);
  assert.equal(stop.source_sequence, 154);
  assert.equal(stop.lat, 22.62976939);
  assert.equal(stop.lon, 120.3571438);
  assert.equal(anchor.distance_m, Math.round(distance(stop.lat, stop.lon, +fleet.y, +fleet.x) * 10) / 10);
  const city = scope.capture.city_files.find(c => c.file === anchor.city_file);
  assert.equal(city.sha256, "24f4b0315e3c30065aa7a41c6c7ffd74c6fc718c21212bebac45ecc75b2ea206");
  assert.equal(anchor.sha256, "dcca7ecf76e77d4cfa3d1acd7b457795664d4e0397ac1c8bdf5a221cd3f65528");
  assert.equal(Date.parse(anchor.device_time), Date.parse(fleet.time + "+08:00"));
  assert.ok(Date.parse(city.received) < Date.parse(anchor.device_time));
  assert.equal(Date.parse(anchor.receipt) - Date.parse(anchor.device_time), 45607);
  const index = indexGushanEstimates({success:true,errorCode:0,data:[municipal]});
  assert.ok(exclusiveCityWindow(stop, "recycling", index, fleet.car));
  assert.deepEqual(anchor.city_window, [municipal.estime_s, municipal.estime_e]);
});

test("field-reviewed Friday garbage assignments require independently published addresses, weekdays and regular plates", async () => {
  const review = JSON.parse(await readFile("data/stop-estimate-reviews/kaohsiung.json"));
  const garbage = scopes.filter(s => s.capture && s.stream === "garbage");
  const firstEvening = garbage.filter(s => s.capture.city_files[0].file === "20261204-164318-estimates.json.gz");
  assert.equal(firstEvening.length, 7);
  assert.equal(firstEvening.reduce((n,s) => n+s.visits.length, 0), 135);
  for (const assignment of garbage) {
    const {capture} = assignment;
    const observed = new Set(assignment.anchors.map(a => a.stop));
    assert.ok(observed.size > 0);
    const visits = records.filter(s => assignment.visits.includes(s.id));
    assert.equal(visits.length, assignment.visits.length);
    for (const visit of visits) {
      const {source_url} = visit.days_correction.garbage;
      const source = review.weekday_sources[source_url];
      const matches = source.visits.filter(row => row.id === visit.id);
      assert.equal(matches.length, 1);
      assert.equal(source.city_route, visit.route_id);
      assert.equal(source.ministry_plate.split("(")[0], assignment.plate.replace("-", ""));
      const published = matches[0];
      const expectedAddress = source.city_route.startsWith("三民東區-") ? "三民東區"+visit.addr : visit.addr;
      assert.equal(published.address, expectedAddress);
      assert.equal(published.time, visit.time);
      assert.deepEqual(published.days, visit.days.garbage);
      assert.equal(assignment.city_windows[visit.id].length, capture.city_files.length);
      assert.equal(scopedCityEstimate([assignment], visit, "2026-12-04", "general"), assignment);
      assert.equal(scopedCityEstimate([assignment], visit, "2026-12-05", "general"), undefined);
    }
    for (const a of assignment.anchors) {
      assert.ok(assignment.visits.includes(a.stop) && a.distance_m <= 45);
      const device = Date.parse(a.device_time);
      const city = capture.city_files.find(c => c.file === a.city_file);
      assert.ok(Date.parse(city.received) <= device && device <= Date.parse(a.receipt));
    }
  }
});

test("two plates on the same Fengshan run resolve separate materials, even when the garbage forecast expires", () => {
  const garbage = scopes.find(s => s.route === scope.route && s.stream === "garbage");
  const visit = records.find(s => s.id === "kaohsiung-3bcd4e0421f5965cb789");
  const anchor = garbage.anchors.find(a => a.device_time === "2026-12-04T17:37:57.000+08:00");
  assert.equal(anchor.stop, visit.id);
  assert.equal(anchor.distance_m, Math.round(distance(visit.lat,visit.lon,22.62881,120.3571)*10)/10);
  assert.deepEqual(anchor.city_window, ["17:27","17:29"]);
  assert.deepEqual(anchor.window, ["17:36","17:38"]);
  assert.equal(scopedCityEstimate(scopes,visit,"2026-12-04","recycling").plate,"KEM-2321");
  assert.equal(scopedCityEstimate(scopes,visit,"2026-12-04","general").plate,"KEU-5596");
});

test("Zuoying’s Friday garbage forecast follows the published plate and fourteen exact second-trip stops", () => {
  const assignment = scopes.find(s => s.route === "左營區-十四-2" && s.stream === "garbage");
  const stop = records.find(r => r.id === "kaohsiung-ec9cb58ad4bca985d0d9");
  assert.equal(assignment.plate, "KEH-6609");
  assert.equal(assignment.visits.length, 14);
  assert.equal(stop.addr, "重立路與文水路口");
  const fix = assignment.anchors.find(a => a.device_time === "2026-12-04T20:11:57.000+08:00");
  assert.equal(fix.stop, stop.id);
  assert.equal(fix.distance_m, Math.round(distance(stop.lat,stop.lon,22.68214,120.3071) * 10) / 10);
  assert.deepEqual(fix.window, ["20:10", "20:12"]);
  assert.deepEqual(fix.city_window, ["20:10", "20:12"]);
  assert.equal(fix.city_file, "20261204-201010-estimates.json.gz");
  const city = assignment.capture.city_files.find(c => c.file === fix.city_file);
  assert.equal(city.sha256, "37732876f6e3c00d4461de1868a26eaa7e09575a2ca0a1f820aad04d4b5b9fd7");
  assert.equal(Date.parse(fix.receipt) - Date.parse(fix.device_time), 10817);
  assert.equal(fix.sha256, "69a8a141f182cc3895970ff8b0f77af81c696daf63bc9533b6193c99f1c174e6");
  assert.equal(scopedCityEstimate(scopes, stop, "2026-12-04", "recycling"), undefined);
  const unchecked = records.find(r => r.route_id === assignment.route && !assignment.visits.includes(r.id));
  assert.ok(unchecked);
  assert.equal(scopedCityEstimate(scopes, unchecked, "2026-12-04", "general"), undefined);
});

test("withdrawn Sanmin forecasts retain scheduled weekdays, while ambiguous Nanzi geometry supplies no forecast", async () => {
  const review = JSON.parse(await readFile("data/stop-estimate-reviews/kaohsiung.json"));
  assert.deepEqual(review.withdrawn_scopes.map(s => [s.route, s.visits.length]), [["三民東區-四-2", 16],["三民東區-九-2", 6]]);
  assert.equal(review.rejected_anchors.length, 9);
  for (const retired of review.withdrawn_scopes) {
    for (const id of retired.visits) {
      const stop = records.find(r => r.id === id);
      assert.ok(stop.days.garbage.includes(5));
      assert.equal(scopedCityEstimate(scopes, stop, "2026-12-04", "general"), undefined);
    }
  }
  const nanzi = records.find(r => r.id === "kaohsiung-51408f03860de12fed03");
  const adjacent = records.find(r => r.route_id === nanzi.route_id && r.addr === "惠春街151號大樓");
  assert.deepEqual([nanzi.lat,nanzi.lon], [adjacent.lat,adjacent.lon]);
  const candidate = review.rejected_candidates.find(r => r.stop === nanzi.id);
  assert.equal(candidate.adjacent_stop, adjacent.id);
  assert.deepEqual(candidate.in_window_fixes.map(f => f.distance_m), [131.3, 96.1, 44.2]);
  assert.equal(candidate.in_window_fixes[2].reported_address, adjacent.village + " " + adjacent.addr);
  assert.equal(scopedCityEstimate(scopes, nanzi, "2026-12-04", "general"), undefined);
});
