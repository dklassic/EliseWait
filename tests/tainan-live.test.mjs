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

test("assignment switches are independent and overlapping use of a plate fails closed", () => {
  const first = area.assigned_trips.find(t => t.route_id === selected.route_id);
  const matching = records => tainanTrip({...area, assigned_trips: records}, selected, stops, date);
  const elsewhere = {...first, route_id: "other", district: "another", visits: first.visits.map(v => ({...v, stop: v.stop + "-other"}))};
  assert.ok(matching([first, {...elsewhere, enabled: false}]));
  assert.ok(matching([first, {...elsewhere, visits: [{stop: "other", start: "15:00", end: "15:07"}]}]));
  assert.equal(matching([{...first, enabled: false}]), null);
  assert.equal(matching([first, elsewhere]), null);
  assert.equal(matching([first, {...first, plate: "SUBSTITUTE"}]), null);
  assert.ok(tainanTrip({id: "tainan", assigned_trip: first}, selected, stops, date));
});

test("Rende's signed windows and national plate assignment serve the same Wednesday/Friday visits", () => {
  const rows = snapshot.records.filter(r => r.route_id === "仁德區-461").sort((a, b) => a.sequence - b.sequence);
  const assigned = tainanTrip(area, rows[4], rows, date);
  assert.equal(assigned.stops.length, 22);
  assert.equal(assigned.plate, "AAQ-008");
  assert.equal(assigned.source_url, "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6111490119&ddsPageID=LINEINFO");
  assert.deepEqual(assigned.sources, ["https://w3fs.tainan.gov.tw/001/Upload/159/ckfile/57a1545f-d781-4c71-a6c2-1ed77cbbb0bc.pdf#page=37"]);
  assert.deepEqual(assigned.stops.slice(0, 3).map(r => [r.time, r.end_time]), [["14:18","14:20"],["14:30","14:33"],["14:35","14:37"]]);
  assert.equal(tainanTrip(area, rows[22], rows, date), null);
  assert.equal(tainanTrip(area, rows[4], rows, "2026-12-05"), null);
  assert.ok(tainanTrip(area, rows[4], rows, "2026-12-09"));
  assert.equal(tainanTrip(area, rows[4], rows.map(r => r.sequence === 4 ? {...r, lat: null} : r), date), null);
  const disabled = {...area, assigned_trips: area.assigned_trips.map(r => r.plate === assigned.plate ? {...r, enabled: false} : r)};
  assert.equal(tainanTrip(disabled, rows[4], rows, date), null);
  assert.ok(tainanTrip(disabled, selected, stops, date));
  // Municipal reading received 14:23:18 Taiwan. It was near the first visit at
  // observation time and too old for the resident's real-time panel on receipt.
  const first = observations({success: true, data: [{car: "AAQ-008", linid: "976594385", time: "2026-12-04 14:19:28",
    x: 120.263427, y: 22.939798}]}, "tainan_positions");
  const see = (fixes, now) => tainanObservation(assigned, rows[4], date, fixes, local(now), 300);
  assert.equal(see(first, "14:19:30")?.vehicle.id, "AAQ-008");
  assert.equal(see(first, "14:23:18"), null);
  const second = observations({success: true, data: [{car: "AAQ-008", linid: "976594385", time: "2026-12-04 14:29:58",
    x: 120.230690, y: 22.930803}]}, "tainan_positions");
  assert.equal(see(second, "14:30:00")?.vehicle.id, "AAQ-008");
  assert.equal(see(second, "14:36:36"), null);
  const fourth = observations({success: true, data: [{car: "AAQ-008", linid: "976594385", time: "2026-12-04 14:44:58", x: 120.217863, y: 22.917998}]}, "tainan_positions");
  assert.equal(see(fourth, "14:45:00")?.vehicle.id, "AAQ-008");
  assert.equal(see(fourth, "14:48:16"), null);
  // These two source fixes are over ten minutes apart, with an intervening
  // road sighting. They validate the assignment without yielding a stop count.
  assert.equal(see([...first, ...second], "14:30:00"), null);
  assert.equal(see(first.map(r => ({...r,id: "SUBSTITUTE"})), "14:19:30"), null);
});

test("Jiali resolves the first departure, touching dwell boundaries and its own plate", () => {
  const rows = snapshot.records.filter(r => r.route_id === "佳里區-153").sort((a, b) => a.sequence - b.sequence);
  const run = tainanTrip(area, rows[6], rows, date);
  assert.equal(run.plate, "089-UT");
  assert.equal(run.stops.length, 22);
  assert.equal(run.stops[18].end_time, run.stops[19].time);
  assert.deepEqual(run.stops.slice(2, 4).map(r => [r.time, r.end_time]), [["14:28","14:35"],["14:38","14:43"]]);
  assert.equal(run.source_url, "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6971490533&ddsPageID=LINEINFO");
  assert.ok(run.sources[0].endsWith("#page=15"));
  const bad = area.assigned_trips.map(record => record.route_id !== run.route_id ? record :
    {...record, visits: record.visits.map((v,i) => i === 18 ? {...v,end:"16:25"} : v)});
  assert.equal(tainanTrip({...area, assigned_trips: bad}, rows[6], rows, date), null);
  assert.equal(tainanTrip(area, rows[6], rows, "2026-12-10"), null);
  for (const [row, receipt] of [
    [{car: "089-UT", linid: "976586469", time: "2026-12-04 14:29:50", x: 120.161537, y: 23.157742}, "14:36:36"],
    [{car: "089-UT", linid: "976586469", time: "2026-12-04 14:44:50", x: 120.175942, y: 23.158608}, "14:48:16"],
  ]) {
    const fix = observations({success: true, data: [row]}, "tainan_positions");
    assert.equal(tainanObservation(run, rows[6], date, fix, fix[0].when, 300)?.vehicle.id, "089-UT");
    assert.equal(tainanObservation(run, rows[6], date, fix, local(receipt), 300), null);
  }
});

function fieldFixTimes(trip, target, samples) {
  const accepted = [];
  for (const sample of samples) {
    const rows = sample.rows.filter(row => row.car === trip.plate);
    const fixes = observations({success: true, data: rows}, "tainan_positions");
    const result = tainanObservation(trip, target, date, fixes, Date.parse(sample.retrieved_at), 300);
    if (result) {
      assert.equal(result.vehicle.id, trip.plate);
      assert.equal(result.progress, null);
      accepted.push(rows[0].time);
    }
  }
  return accepted;
}

test("Xinying route 1 recognizes its assigned second departure within the city’s published stop windows", async () => {
  const rows = snapshot.records.filter(row => row.route_id === "新營區-273").sort((a, b) => a.sequence - b.sequence);
  const target = rows.at(-1), trip = tainanTrip(area, target, rows, date);
  assert.equal(trip.plate, "495-N3");
  assert.equal(trip.stops.length, 26);
  assert.deepEqual([trip.stops[0].time, trip.stops.at(-1).end_time], ["19:40", "20:45"]);
  assert.equal(tainanTrip(area, rows[23], rows, date), null);
  assert.equal(tainanTrip(area, target, rows, "2026-12-07"), null);

  const city = (time, x, y) => observations({success: true, data: [{
    car: "495-N3", linid: "976597450", time: "2026-12-04 " + time, x, y
  }]}, "tainan_positions")[0];
  const see = (fixes, receipt) => tainanObservation(trip, target, date, fixes, local(receipt), 300);

  const field = JSON.parse(await readFile(new URL("./fixtures/tainan-xinying-friday-gps.json", import.meta.url)));
  const accepted = fieldFixTimes(trip, target, field.samples);
  assert.deepEqual(accepted, ["2026-12-04 20:14:56", "2026-12-04 20:29:57"]);
  const between = observations({success: true, data: field.samples[1].rows}, "tainan_positions").filter(row => row.id === trip.plate);
  assert.equal(tainanObservation(trip, target, date, between, between[0].when, 300), null);

  // Even adjacent, on-time test coordinates cannot grant a position-only
  // review permission to display a stop count.
  const [from, to] = rows.slice(38, 40);
  const adjacent = [city("20:15:00", from.lon, from.lat), city("20:18:15", to.lon, to.lat)];
  const checked = see(adjacent, "20:18:20");
  assert.equal(checked?.vehicle.id, "495-N3");
  assert.equal(checked.progress, null);
  assert.equal(tainanObservation({...trip, ordered_progress: true}, target, date, adjacent, local("20:18:20"), 300)?.progress.sequence, 40);
  const overlapping = {...trip, label: "Other same-plate run"};
  assert.equal(tainanTrip({...area, assigned_trips: [...area.assigned_trips, overlapping]}, target, rows, date), null);
});


test("Xinying route 8 matches its own plate on the second Friday departure", async () => {
  const rows = snapshot.records.filter(row => row.route_id === "新營區-280").sort((a, b) => a.sequence - b.sequence);
  const target = rows.at(-1), trip = tainanTrip(area, target, rows, date);
  assert.deepEqual([trip.plate, trip.stops.length, trip.stops[0].sequence, trip.stops.at(-1).end_time],
    ["KER-3720", 26, 32, "21:05"]);
  assert.equal(tainanTrip(area, rows[30], rows, date), null);
  assert.equal(tainanTrip(area, target, rows, "2026-12-05"), null);
  const field = JSON.parse(await readFile(new URL("./fixtures/tainan-xinying-friday-gps.json", import.meta.url)));
  const accepted = fieldFixTimes(trip, target, field.samples);
  assert.deepEqual(accepted, ["2026-12-04 20:14:40", "2026-12-04 20:29:40", "2026-12-04 20:44:40"]);
  const ambiguous = observations({success: true, data: field.samples[4].rows}, "tainan_positions").find(row => row.id === trip.plate);
  assert.equal(tainanObservation(trip, target, date, [ambiguous], ambiguous.when, 300), null);
});
