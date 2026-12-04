import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {observations} from "../crates/trash-web/static/gps.js";
import {taichungObservation, taichungVisit} from "../crates/trash-web/static/taichung-live.js";

const {records} = JSON.parse(await readFile(new URL("../data/snapshots/taichung-stop-schedule.json", import.meta.url)));
const date = "2026-12-04";
const examples = [
  {id: "taichung-41e675a75da98792dd45-1250-1255", seen: "12:55:00", meters: 40, raw:
    {lineid: "28538", car: "KEL-2310", time: "20261204T124936", location: "臺中市神岡區 北庄里", X: "120.678222", Y: "24.257140"}},
  {id: "taichung-c09ba17da90a3c587598-1356-1359", seen: "14:00:00", meters: 70, raw:
    {lineid: "29085", car: "KED-9067", time: "20261204T135437", location: "臺中市豐原區 鎌村里", X: "120.730358", Y: "24.230197"}},
];

for (const sample of examples) {
  const selected = records.find(row => row.id === sample.id);
  const [fix] = observations([sample.raw], "taichung_positions");
  const now = Date.parse(date + "T" + sample.seen + "+08:00");
  const visit = taichungVisit(selected, records, date, "general");
  test(sample.raw.car + " was observed near its unique house-number window in the 4 December municipal reports", () => {
    assert.deepEqual(taichungObservation(visit, fix, now), {vehicle: fix, addressDistance: sample.meters});
    assert.equal(selected.route_order_known, false);
    for (const wrong of [{id: "other"}, {lat: NaN}, {lon: Infinity}, {lat: fix.lat + .003},
      {address: sample.raw.location + "外"}, {when: fix.when + 86400000}, {when: now + 1000},
      {when: now - 8 * 60000}])
      assert.equal(taichungObservation(visit, {...fix, ...wrong}, now), null);
    assert.equal(taichungObservation(visit, fix, visit.closes), null);
    assert.equal(taichungObservation(visit, fix, now + 86400000), null);
    for (const duplicate of [{...selected, id: "other"}, {...selected, id: "unknown", lat: null, lon: null},
      {...selected, id: "other-truck", scheduled_plate: "SUBSTITUTE"}])
      assert.equal(taichungObservation(taichungVisit(selected, [...records, duplicate], date, "general"), fix, now), null);
    for (const material of ["recycling", "food"]) assert.equal(taichungVisit(selected, records, date, material), null);
    for (const change of [{scheduled_plate: ""}, {village: ""}, {point_source_url: ""}, {lat: null},
      {days: {garbage: [6]}}, {end_time: undefined}])
      assert.equal(taichungVisit({...selected, ...change}, records, date, "general"), null);
  });
}

test("conflicting same-time position or area reports suppress a Taichung truck", () => {
  const raw = examples[0].raw;
  for (const conflict of [{location: "臺中市神岡區 其他里"}, {X: "120.7"}, {lineid: "different"}]) {
    assert.deepEqual(observations([raw, {...raw, ...conflict}], "taichung_positions"), []);
    assert.deepEqual(observations([{...raw, ...conflict}, raw], "taichung_positions"), []);
  }
});
