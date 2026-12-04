import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {evaluateArrivals} from "../scripts/evaluate-arrivals.mjs";
import {arrivalPrediction, at, minute} from "../crates/trash-web/static/arrival-estimator.js";

const json = async name => JSON.parse(await readFile(new URL(name, import.meta.url), "utf8"));
const sample = await json("./fixtures/arrival-evidence.example.json");
const snapshot = await json("../data/snapshots/kaohsiung-gushan-stop-schedule.json");
const stops = snapshot.records.filter(r => r.route_id === sample.route).sort((a, b) => a.sequence - b.sequence);
const split = "2026-10-01";
const localClock = t => new Date(t + 480 * minute).toISOString().slice(11, 19);
function simulation() {
  const evidence = {...sample, observations: [], service_dates: [], evidence_kind: "operator_verified"};
  for (let i = 0; i < 70; i++) {
    const day = new Date(Date.UTC(2026, 8, 15 + i));
    const date = day.toISOString().slice(0, 10);
    if (!stops[0].days.garbage.includes(day.getUTCDay())) continue;
    evidence.service_dates.push(date);
    for (const target of stops) {
      const anchor = stops.find(r => {
        const lead = at(date, target.time) - at(date, r.time);
        return r.sequence >= 2 && lead >= 6 * minute && lead <= 16 * minute;
      });
      if (!anchor) continue;
      const upstream = at(date, anchor.time) + 4 * minute;
      const truth = at(date, target.time) + 4 * minute + (i % 3 - 1) * 25000;
      evidence.observations.push({date, stop: target.id, anchor: anchor.id, observed: localClock(upstream),
        issued: localClock(upstream + minute), actual: localClock(truth), anchor_ref: "test-dwell",
        truth_kind: "operator_stop_event", truth_ref: "test-event"});
    }
  }
  return evidence;
}

test("an incomplete example includes unsampled scheduled visits and cannot produce an approved model", () => {
  const {report, model} = evaluateArrivals(snapshot, sample, "2026-12-03");
  assert.equal(report.held_out_days, 2);
  assert.ok(report.eligible_held_out > sample.observations.length);
  assert.equal(report.timetable_all_eligible.checked, 1);
  assert.equal(report.forecast_coverage, 0);
  assert.equal(model, null);
  assert.throws(() => evaluateArrivals(snapshot, {...sample, observations: [...sample.observations, sample.observations[0]]}, split));
  assert.throws(() => evaluateArrivals(snapshot, {...sample, observations: [{...sample.observations[0], truth_ref: ""}]}, split));
});

test("whole-day calibration produces a revision-matched model, an independent baseline and bounded intervals", () => {
  const input = simulation();
  const {report, model} = evaluateArrivals(snapshot, input, split);
  assert.ok(report.qualifies && report.app.checked >= 100 && report.app.days_checked >= 5);
  assert.ok(report.app.p90_abs_minutes < report.timetable_same_visits.p90_abs_minutes);
  assert.equal(report.app.early_misses, 0);
  assert.ok(report.app.inside_fraction >= .85 && report.app.max_width_minutes <= 6);
  const date = "2026-11-24";
  const anchor = stops[1], target = stops[4], observed = at(date, anchor.time) + 4 * minute;
  const selected = {area: "kaohsiung", routeStops: stops, stop: target, stream: "garbage", date};
  const estimate = arrivalPrediction([model], selected, anchor, observed, observed + minute);
  assert.ok(estimate?.start < estimate?.end);
  assert.equal(estimate.observed, observed);
  for (const variation of [{stream: "recycling"}, {date: model.evaluated_through}, {date: "2028-01-01"},
    {routeStops: stops.map(s => ({...s, lat: null}))}])
    assert.equal(arrivalPrediction([model], {...selected, ...variation}, anchor, observed, observed + minute), null);
  assert.equal(arrivalPrediction([], selected, anchor, observed, observed + minute), null);
  assert.equal(arrivalPrediction([model], selected, anchor, observed, observed + 5 * minute), null);
  assert.equal(evaluateArrivals(snapshot, {...input, evidence_kind: "synthetic"}, split).model, null);
  assert.equal(evaluateArrivals(snapshot, {...input, matching_defects: ["wrong-stream"]}, split).model, null);
});

test("early misses on held-out dates count even when another lead-time band passes", () => {
  const input = simulation();
  for (const row of input.observations.filter(r => r.date >= split)) {
    if (row.stop === stops[4].id) row.actual = "16:17:10";
  }
  const {report, model} = evaluateArrivals(snapshot, input, split);
  assert.ok(report.app.early_misses && report.horizon["5–10"].app.early_misses);
  assert.equal(model, null);
});
