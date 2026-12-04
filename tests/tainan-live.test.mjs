import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {tainanTrip, tainanObservation} from "../crates/trash-web/static/tainan-live.js";
import {observations} from "../crates/trash-web/static/gps.js";

const area = JSON.parse(execFileSync("python3", ["-c", `import json,tomllib
with open("data/areas.toml","rb") as f: print(json.dumps(next(x for x in tomllib.load(f)["area"] if x["id"]=="tainan"),default=str))`]));
const snapshot = JSON.parse(await readFile(new URL("../data/snapshots/tainan-stop-schedule.json", import.meta.url)));
const stops = snapshot.records.filter(r => r.route_id === "北區-28").sort((a, b) => a.sequence - b.sequence);
const selected = stops[9], date = "2026-12-04", trip = tainanTrip(area, selected, stops, date);
const local = time => Date.parse(date + "T" + time + "+08:00");
const fix = (i, time) => ({when: local(time), id: "498-N3", route: "976473977", lat: stops[i].lat, lon: stops[i].lon});
const seen = (rows, time) => tainanObservation(trip, selected, date, rows, time || rows.at(-1).when, 300);

test("reviewed Tainan stops bind ten addresses and dwell windows to the first departure of 北區-28", () => {
  assert.equal(trip.stops.length, 10);
  assert.equal(trip.stops[8].end_time, "08:25");
  assert.equal(stops[10].time, "09:30");
  for (const [target, visits, day] of [[stops[10], stops, date], [selected, stops.slice(1), date],
    [selected, stops, "2026-12-06"], [selected, stops, "2027-01-04"], [selected, stops, "2026-12-03"],
    [selected, stops.map(r => r.sequence === 2 ? {...r, lon: 120.16} : r), date],
    [selected, stops.map(r => r.sequence === 5 ? {...r, addr: "北安路一段35號"} : r), date],
    [selected, [...stops, stops[0]], date]])
    assert.equal(tainanTrip(area, target, visits, day), null);
});

test("Tainan first-trip position and progress require the assigned plate and independent location/time confirmations", () => {
  // Positive coordinates are deterministic replays at the city's mapped visits.
  const prior = fix(7, "08:08:10"), current = fix(8, "08:18:00");
  assert.ok(seen([current]).vehicle);
  assert.equal(seen([current]).progress, null);
  assert.deepEqual(seen([prior, current]).progress, {sequence: 9, stopId: "北區-28-9", remaining: 1, passed: false});
  for (const rows of [[{...current, id: "499-N3"}], [fix(8, "08:05:00")], [fix(10, "09:30:00")],
    [prior, {...current, lat: 23.04}], [current, prior], [prior, {...current, route: "changed"}]]) assert.equal(seen(rows), null);
  assert.equal(seen([current], current.when + 121000), null);
  // Real municipal response from the off-shift 12:49:40 service read on December 4.
  const depot = observations({success: true, data: [{linid: "976473977", car: "498-N3", time: "2026-12-04 12:49:40",
    location: "北區、安南區清潔隊", x: "120.158812", y: "23.041015"}]}, "tainan_positions");
  assert.equal(seen(depot), null);
});
