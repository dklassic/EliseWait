import assert from "node:assert/strict";
import test from "node:test";
import {reviewRoutes} from "../scripts/review-new-taipei-routes.mjs";
import {newTaipeiAnchor, newTaipeiProgress, sameReviewedNewTaipeiRun} from "../crates/trash-web/static/new-taipei-live.js";

const date = "2026-12-04", route = "230001";
const stops = ["14:00", "14:05", "14:10", "14:15"].map((time, i) => ({
  id: route + "-" + (i + 1), route_id: route, district: "test", route: "scheduled",
  lat: 25.02 + i * .002, lon: 121.5, days: {garbage: [5]}, time, sequence: i + 1,
}));

function sample(time, positions) {
  const header = "lineid,car,time,longitude,latitude";
  const rows = positions.map(p => [route, p.plate || "TEST", "2026/12/04 " + (p.time || time) + ":04", p.lon ?? 121.5, p.lat].join(","));
  return {retrieved_at: date + "T" + time + ":08+08:00", text: [header, ...rows].join("\n")};
}
const samples = stops.slice(0, 3).map(stop => sample(stop.time, [stop]));

test("route audit identifies advances and the next scheduled visit for one reporting truck", () => {
  const run = reviewRoutes(stops, samples).routes[0];
  assert.equal(run.qualified, true);
  assert.deepEqual(run.advances, [[1, 2], [2, 3]]);
  assert.deepEqual(run.next, {id: "230001-4", sequence: 4, time: "14:15"});
  assert.throws(() => reviewRoutes(stops, [samples[0], samples[0]]), /interval/);

  const changedPlate = sample("14:05", [{...stops[1], plate: "OTHER"}]);
  const reverse = sample("14:10", [{...stops[0], time: "14:09"}]);
  const away = sample("14:10", [{lat: 24.97}]);
  for (const reads of [[samples[0], changedPlate, samples[2]], [samples[0], samples[1], reverse], [samples[0], samples[1], away]])
    assert.equal(reviewRoutes(stops, reads).routes[0].qualified, false);
  assert.equal(reviewRoutes(stops.map(row => ({...row, days: {garbage: [1]}})), samples).routes[0].qualified, false);
});

test("conflicting observations and route or vehicle substitutions override otherwise usable positions", () => {
  const sameTimestamp = sample("14:05", [stops[1], {...stops[1], lat: 25.25}]);
  const twoVehicles = sample("14:05", [stops[1], {...stops[1], plate: "TEST-2"}]);
  for (const conflict of [sameTimestamp, twoVehicles])
    assert.equal(reviewRoutes(stops, [samples[0], conflict, samples[2]]).routes[0].qualified, false);
  const switched = {...samples[2], text: samples[2].text.replace(route, "230002")};
  const audit = reviewRoutes(stops, [samples[0], samples[1], switched]);
  assert.equal(audit.changed_assignments, 1);
  assert.ok(audit.routes.every(row => !row.qualified));
  const duplicate = sample("14:05", [stops[1], stops[1]]);
  assert.equal(reviewRoutes(stops, [samples[0], duplicate]).reads[1].exact_duplicates, 1);
});

test("a sequence count requires separate positions and unambiguous scheduled places", () => {
  const received = Date.parse(date + "T14:00:07+08:00");
  const raw = {id: "TEST", lat: stops[0].lat, lon: stops[0].lon, when: received - 3000};
  const overlapping = [stops[0], {...stops[1], lat: stops[0].lat + .00001}];
  assert.equal(newTaipeiAnchor(raw, date, overlapping, received), null);
  const from = newTaipeiAnchor(raw, date, stops, received);
  const later = {...raw, lat: stops[1].lat, when: raw.when + 300000};
  const to = newTaipeiAnchor(later, date, stops, received + 300000);
  assert.equal(newTaipeiProgress(from, to, stops[2], stops).remaining, 1);
  assert.equal(newTaipeiProgress(to, from, stops[2], stops), null);
  const stationary = {...to, fix: {...to.fix, lat: from.fix.lat, lon: from.fix.lon}};
  assert.equal(newTaipeiProgress(from, stationary, stops[2], stops), null);
});

test("route matching requires the complete reviewed service-day variant", () => {
  const variant = [...stops, {...stops[0], id: "extra", days: {garbage: [2]}}];
  assert.ok(sameReviewedNewTaipeiRun(5, variant, stops));
  assert.equal(sameReviewedNewTaipeiRun(5, variant, variant), false);
  assert.equal(sameReviewedNewTaipeiRun(5, variant, stops.slice(1)), false);
});
