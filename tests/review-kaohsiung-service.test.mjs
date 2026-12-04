import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {gzipSync} from "node:zlib";
import {loadArchive, reviewService} from "../scripts/review-kaohsiung-service.mjs";

const date = "2026-12-04";
const clock = (time, day = date) => Date.parse(day + "T" + time + "+08:00");
const stops = [
  ["16:05", "16:08", 22.657928, 120.279267], ["16:10", "16:12", 22.66371718, 120.2829658],
  ["16:13", "16:15", 22.6657779, 120.2861803],
].map(([time, end_time, lat, lon], i) => ({id: "visit-" + i, sequence: i + 1, time, end_time, lat, lon,
  addr: "address-" + i, district: "鼓山區", village: "前峰里", responsibility: "三", run: "1",
  route_id: "鼓山區-三-1", days: {garbage: [1, 2, 4, 5, 6], recycling: [2, 5]}}));
const raw = (source, received, data) => {
  const payload = {success: true, errorCode: 0, data};
  return {source, started: received - 500, received, payload,
    sha256: createHash("sha256").update(JSON.stringify(payload)).digest("hex")};
};
const cityRows = stops.flatMap(row => ["垃圾", "資收"].map(task => ({area: row.district, area_name: row.responsibility,
  village: row.village, trips_name: row.run, task, caption: row.addr, today_s: row.time, today_e: row.end_time,
  estime_s: row.time, estime_e: row.end_time, car_licence: task === "垃圾" ? "G" : "R"})));
const fleet = (i, time, car = "G") => raw("observations", clock(time) + 5000, [{car, x: stops[i].lon,
  y: stops[i].lat, time: date + "T" + time, linid: "field-run"}]);
const c = raw("estimates", clock("16:06:00"), cityRows);
const f1 = fleet(0, "16:08:05"), f2 = fleet(1, "16:10:00");

test("offline replay matches each stream and preserves successive fixes across fleet reads", () => {
  const report = reviewService(stops, [f2, c, f1], date);
  const [city, first, next] = report.receipts;
  assert.deepEqual(city.recycling.displayed_city_window_sequences, [1, 2, 3]);
  assert.equal(report.city_publications[0].matched_visits.recycling[0].plate, "R");
  assert.equal(first.garbage.displayed_truck_pins[0].nearest_sequence, 1);
  assert.equal(first.garbage.confirmed_progress.length, 0);
  assert.equal(next.garbage.confirmed_progress[0].sequence, 2);
  assert.deepEqual(next.garbage.confirmed_progress[0].targets.at(-1), {selected_sequence: 3, remaining: 1, passed: false});
  assert.deepEqual(next.recycling.displayed_truck_pins, []);
  assert.deepEqual(next.garbage.app_prediction_sequences, []);
  assert.equal(next.last_city_receipt, city.time);
  assert.equal(report.streams.garbage.fleet_receipts_with_last_city_assigned_plate, 2);
  assert.equal(report.streams.recycling.fleet_receipts_with_last_city_assigned_plate, 0);
  assert.equal(report.streams.garbage.unique_displayed_fixes.length, 2);
  assert.equal(report.streams.garbage.distinct_device_fixes_seen, 2);
  assert.deepEqual(report.streams.garbage.unique_stop_sequences, [1, 2]);
  assert.equal(report.streams.garbage.confirmed_progress[0].sequence, 2);
});

test("later dwell receipts keep a count without becoming additional advances", () => {
  const report = reviewService(stops, [c, f1, f2, fleet(1, "16:11:00")], date);
  assert.equal(report.receipts.at(-1).garbage.confirmed_progress[0].sequence, 2);
  assert.equal(report.streams.garbage.confirmed_progress.length, 1);
  assert.equal(report.streams.garbage.confirmed_progress[0].device_time, "2026-12-04T16:10:00.000+08:00");
});

test("a missing or failed intermediate fleet read breaks the chain; prior estimates must still be fresh", () => {
  const missing = raw("observations", clock("16:09:01"), []);
  const failed = {source: "observations", started: clock("16:09:01"), error: "timed out"};
  for (const interrupted of [missing, failed]) {
    const after = reviewService(stops, [c, f1, interrupted, f2], date).receipts.at(-1).garbage;
    assert.equal(after.displayed_truck_pins.length, 1);
    assert.deepEqual(after.confirmed_progress, []);
  }
  const expired = reviewService(stops, [{...c, started: clock("15:56:00")}, f1, f2], date).receipts.at(-1).garbage;
  assert.deepEqual(expired.displayed_city_window_sequences, []);
  assert.deepEqual(expired.displayed_truck_pins, []);
});

test("the citywide assignment index suppresses a near fix shared by an overlapping outside run", () => {
  const other = {...cityRows[0], area: "小港區", today_e: "16:15", estime_e: "16:15"};
  const city = raw("estimates", c.received, [...cityRows, other]);
  const checked = reviewService(stops, [city, f1, f2], date).receipts.at(-1);
  assert.equal(checked.garbage.matching_fleet_fixes.length, 1);
  assert.deepEqual(checked.garbage.displayed_truck_pins, []);
});

test("a withdrawn plate remains in the fleet evidence without receiving a pin or progress", () => {
  const removal = raw("estimates", clock("16:09:00"), cityRows.filter(row => row.task === "資收"));
  const report = reviewService(stops, [c, f1, removal, f2], date);
  const after = report.receipts.at(-1).garbage;
  assert.deepEqual(after.last_city_assignments, []);
  assert.deepEqual(after.matching_fleet_fixes, []);
  assert.equal(after.previously_assigned_fleet_fixes[0].plate, "G");
  assert.deepEqual(after.displayed_truck_pins, []);
  assert.deepEqual(after.confirmed_progress, []);
  assert.equal(report.streams.garbage.fleet_receipts_with_withdrawn_plate, 1);
});

test("the report records colliding nearby stops and the supplied caption without assigning a pin", () => {
  const overlapping = [stops[0], {...stops[1], lat: stops[0].lat + 0.00028, lon: stops[0].lon}, stops[2]];
  const fix = fleet(0, "16:06:30");
  fix.payload.data[0].location = overlapping[1].addr;
  const row = reviewService(overlapping, [c, fix], date).receipts.at(-1).garbage;
  assert.deepEqual(row.matching_fleet_fixes[0].stops_within_45m, [{sequence: 1, meters: 0}, {sequence: 2, meters: 31}]);
  assert.equal(row.matching_fleet_fixes[0].address, overlapping[1].addr);
  assert.deepEqual(row.displayed_truck_pins, []);
});

test("midnight compares received files and matched stops separately and yields no service-period views", () => {
  const before = raw("estimates", clock("23:53:02"), cityRows);
  const next = raw("estimates", clock("00:03:04", "2026-12-05"), [...cityRows, {...cityRows[0], area: "小港區"}]);
  const changed = raw("estimates", clock("00:13:07", "2026-12-05"), cityRows.filter(row => row.task === "垃圾"));
  const review = reviewService(stops, [before, next, changed], date);
  assert.equal(review.city_publications[1].receipt_date_changed, true);
  assert.equal(review.city_publications[1].citywide_bytes_changed, true);
  assert.equal(review.city_publications[1].matched_visits_changed, false);
  assert.equal(review.city_publications[2].matched_visits_changed, true);
  assert.ok(review.city_publications[2].matched_visits.recycling.every(row => row.missing));
  assert.ok(review.receipts.every(read => !read.garbage.displayed_city_window_sequences.length));
});

test("archive verifies decompressed original bytes and exact request/receipt metadata", async t => {
  const dir = await mkdtemp(join(tmpdir(), "service-review-test-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const bytes = JSON.stringify(c.payload), file = "test.json.gz";
  await writeFile(join(dir, file), gzipSync(bytes));
  const record = {source: "estimates", issued: c.started / 1000, retrieved: c.received / 1000, count: cityRows.length,
    file, sha256: c.sha256, server_date: new Date(c.started).toUTCString()};
  const manifest = join(dir, "observations.ndjson");
  await writeFile(manifest, JSON.stringify(record) + "\n");
  const reads = await loadArchive(dir);
  assert.equal(reads[0].received, c.received);
  assert.equal(reads[0].server_date, record.server_date);
  await writeFile(manifest, JSON.stringify({...record, sha256: "mismatch"}));
  await assert.rejects(loadArchive(dir), /Digest mismatch/);
});
