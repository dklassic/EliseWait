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
