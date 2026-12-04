import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {evaluateArrivals} from "../scripts/evaluate-arrivals.mjs";

const example = "tests/fixtures/municipal-visits-new-taipei.json";
const archive = "tests/fixtures/municipal-visits-new-taipei.schedule.json";
const read = name => JSON.parse(readFileSync(name, "utf8"));
function files(t) {
  const tmp = mkdtempSync(join(tmpdir(), "municipal-visits-"));
  t.after(() => rmSync(tmp, {recursive: true, force: true}));
  return {packet: join(tmp, "packet.json"), out: join(tmp, "import")};
}
function ingest(input, out, ...args) {
  return spawnSync("python3", ["scripts/import-operator-visits.py", input, "--out", out, ...args], {encoding: "utf8"});
}
function packet() {
  const day = "2026-11-29";
  const stops = ["12:00", "12:04", "12:10", "12:16"].map((time, index) => ({
    id: "visit-" + index, sequence: index + 1, addr: "fixture-" + index, district: "中正區",
    time, end_time: time, lat: null, lon: null, days: {garbage: [7]},
  }));
  return {version: 1, evidence_kind: "synthetic", area: "keelung", operator: "test operator",
    reuse_ref: "test agreement", exported_at: "2026-12-02T12:00:00+08:00",
    runs: [{id: "morning-g", route: "test-trip", stream: "garbage", schedule_source: "test-timetable",
      schedule_ref: "test schedule edition", stops, matching_defects: ["fixture only"],
      calendar: {coverage: "complete", dates: ["2026-11-22", day], ref: "test service register"}}],
    assignments: [{id: "shift", run: "morning-g", vehicle: "unit-1", date: day,
      from: day + "T12:00:00+08:00", through: day + "T12:30:00+08:00", ref: "test dispatch record"}],
    fixes: [{id: "gps1", assignment: "shift", observed_at:day + "T12:04:00+08:00",
      received_at:day + "T12:06:00+08:00", lat:25.13, lon:121.75, ref:"test GPS record"}],
    arrivals: [{id: "event1", assignment:"shift", stop:"visit-2", arrived_at:day + "T12:11:00+08:00",
      kind:"operator_stop_event", ref:"test separate operator event"}]};
}
test("real New Taipei GPS records survive a private import beside the pinned route revision", t => {
  const {out} = files(t);
  const result = ingest(example, out, "--schedule", archive);
  assert.equal(result.status, 0, result.stderr);
  const {runs} = read(join(out, "manifest.json"));
  assert.equal(runs[0].evaluation, undefined);
  const snap = read(join(out, runs[0].snapshot)), activity = read(join(out, "activity.json"));
  assert.equal(snap.records.length, 94);
  assert.ok(snap.records.every(r => r.route_id === "234078" && r.end_time === undefined));
  assert.equal(activity.fixes.length, 3);
  assert.deepEqual(activity.arrivals, []);
  assert.ok(activity.assignments.every(a => a.vehicle === "298-R6" && a.from === a.through));
  assert.notEqual(ingest(example, out, "--schedule", archive).status, 0);
});
test("explicit Sunday arrival events produce evaluator input without manufacturing forecasts or missing outcomes", t => {
  const {packet: path, out} = files(t);
  writeFileSync(path, JSON.stringify(packet()));
  const result = ingest(path, out);
  assert.equal(result.status, 0, result.stderr);
  const run = read(join(out, "manifest.json")).runs[0];
  const evidence = read(join(out, run.evaluation)), snap = read(join(out, run.snapshot));
  assert.deepEqual(evidence.observations, [{date:"2026-11-29", stop:"visit-2", actual:"12:11:00",
    truth_kind:"operator_stop_event", truth_ref:"test separate operator event"}]);
  assert.deepEqual(evidence.matching_defects, ["fixture only"]);
  const {report, model} = evaluateArrivals(snap, evidence, "2026-11-29");
  assert.equal(report.timetable_all_eligible.checked, 1);
  assert.equal(report.forecast_coverage, 0);
  assert.equal(model, null);
});
test("a documented simultaneous load of two materials can share an identical vehicle assignment", t => {
  const {packet: path, out} = files(t);
  const data = packet();
  const extra = structuredClone(data.runs[0]); extra.id = "morning-food"; extra.stream = "food";
  extra.stops.forEach(stop => { stop.days.food = [7]; });
  data.runs.push(extra);
  data.assignments[0].shared_load_ref = "test dispatch: shared food-and-garbage load";
  data.assignments.push({...data.assignments[0], id: "food-shift", run: extra.id});
  writeFileSync(path, JSON.stringify(data));
  const result = ingest(path, out);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(join(out, "manifest.json")).runs.length, 2);
});
test("ambiguous dispatch, clock and stop errors cannot produce a partial import", t => {
  const {packet: path, out} = files(t);
  for (const change of [
    p => p.assignments.push({...p.assignments[0], id:"different", vehicle:"unit-2"}),
    p => {p.runs.push({...p.runs[0], id:"trip-two", route:"other"}); p.assignments.push({...p.assignments[0], id:"other", run:"trip-two"});},
    p => {p.arrivals[0].ref=p.fixes[0].ref;}, p => {p.arrivals[0].kind="GPS_proximity";},
    p => {p.arrivals[0].stop="unknown";}, p => {p.arrivals[0].arrived_at="2026-11-29T12:35:00+08:00";},
    p => {p.fixes[0].received_at="2026-11-29T11:59:00+08:00";}, p => {p.fixes[0].observed_at="2026-11-29 12:05:02";},
    p => {p.fixes.push({...p.fixes[0], id:"duplicate", lat:25.14});},
    p => {p.runs[0].stops[1].sequence=1;}, p => {p.runs[0].stops[0].days.garbage=[0];},
    p => {p.area="unknown";}, p => {p.version=2;},
  ]) {
    const data = packet(); change(data);
    writeFileSync(path, JSON.stringify(data));
    assert.notEqual(ingest(path, out).status, 0, String(change));
    assert.equal(existsSync(out), false);
  }
  const historical = read(example);
  historical.runs[0].schedule_sha256 = "changed";
  writeFileSync(path, JSON.stringify(historical));
  assert.match(ingest(path, out, "--schedule", archive).stderr, /revision/);
});
