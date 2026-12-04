import assert from "node:assert/strict";
import {test} from "node:test";
import {gushanView, indexGushanEstimates, scopedCityEstimate} from "../crates/trash-web/static/gushan-live.js";
import {routeSignature} from "../crates/trash-web/static/arrival-estimator.js";

const date = "2026-12-04"; // Friday in Taiwan
const localTime = (time, day = date) => Date.parse(day + "T" + time + "+08:00");
const route = "鼓山區-三-1";
const stops = [
  ["九如四路1400號前", "光榮里", "16:05", "16:08", 22.657928, 120.279267],
  ["九如四路、翠華路397巷口(九如四路1650號)", "前峰里", "16:10", "16:12", 22.66371718, 120.2829658],
  ["翠華路497巷11號前", "前峰里", "16:13", "16:15", 22.6657779, 120.2861803],
].map(([addr, village, time, end_time, lat, lon], i) => ({
  id: "visit-" + (i + 1), district: "鼓山區", responsibility: "三", run: "1", route_id: route,
  addr, village, time, end_time, lat, lon, sequence: i + 1, days: {garbage: [1, 2, 4, 5, 6], recycling: [2, 5]},
}));
const garbage = stops.map(row => ({
  area: row.district, village: row.village, area_name: "三", trips_name: "1", caption: row.addr, task: "垃圾",
  car_licence: "KEF-5687", today_s: row.time, today_e: row.end_time, estime_s: row.time, estime_e: row.end_time,
}));
const recycling = garbage.map(row => ({...row, task: "資收", car_licence: "KEH-6336"}));
const indexed = data => indexGushanEstimates({success: true, errorCode: 0, data});
const selection = {stop: stops[2], routeStops: stops, stream: "garbage", date, allowedRoutes: [route],
  gps: {min_interval_seconds: 60}, arrivals: {min_interval_seconds: 600}};
const receipt = (data, time) => ({rows: indexed(data), status: "ok", started: time - 500, received: time});
// GPS fixes in these tests are synthetic replays anchored to the city's published stop coordinates.
const fix = (index, time, changes) => ({id: "KEF-5687", route: "unit-1", lat: stops[index].lat,
  lon: stops[index].lon, when: localTime(time), ...changes});
function view({selected = selection, data = garbage, trail = [], now = localTime("16:10:00"),
               meta = {}, gpsStatus = "ok", gpsRows = trail.slice(-1)} = {}) {
  return gushanView(selected, {...receipt(data, now), ...meta}, {status: gpsStatus, rows: gpsRows}, trail, now);
}

test("the Gushan window matches district, run, exact visit, both timetable times and stream", () => {
  const now = localTime("16:01:00");
  const rows = [...garbage, {...recycling[0], estime_s: "16:07", estime_e: "16:10"},
    {...garbage[0], area_name: "二", estime_s: "19:00"}];
  const selected = {...selection, stop: stops[0]};
  assert.deepEqual(view({selected, data: rows, now}).estimate, {start: "16:05", end: "16:08", received: now, undated: true});
  assert.equal(view({selected: {...selected, stream: "recycling"}, data: rows, now}).estimate.start, "16:07");
  for (const change of [{caption: "別的地點"}, {today_e: "16:09"}, {area: "苓雅區"},
      {trips_name: "2"}, {village: "另一里"}, {area_name: "一"}, {task: "資收"}]) {
    assert.equal(view({selected, now, data: [{...garbage[0], ...change}]}).estimate, null);
  }
  assert.equal(view({selected, data: [garbage[0], garbage[0]], now}).status, "ambiguous");
  assert.equal(view({selected: {...selected, routeStops: [...stops, {...stops[0], id: "second"}]}, now}).status, "ambiguous");
  assert.throws(() => indexed([{task: "垃圾"}]));
  assert.throws(() => indexGushanEstimates({success: false, data: []}));
  assert.equal(view({data: []}).status, "unassigned");
  const recycleFix = fix(0, "16:05:01", {id: "KEH-6336"});
  assert.deepEqual(view({selected: {...selected, stream: "recycling"}, data: garbage, trail: [recycleFix],
    now: localTime("16:06:00")}), {status: "unassigned", estimate: null, vehicle: null, progress: null});
});

test("future dates, unconfirmed weekdays, prior-day responses and expired/plausibly old city windows fall back", () => {
  const now = localTime("16:05");
  for (const changes of [
    {selected: {...selection, date: "2026-12-05"}},
    {selected: {...selection, allowedRoutes: []}},
    {selected: {...selection, stop: {...stops[2], days: {}}}},
    {meta: {started: now - 600000, received: now - 599999}},
    {meta: {started: localTime("23:59:59", "2026-12-03")}},
    {meta: {responseDate: new Date(now - 86400000).toUTCString()}},
    {meta: {responseAge: "600"}},
    {meta: {status: "failed"}},
    {now: localTime("08:00:00")},
    {now: localTime("18:00:00")},
    {now: localTime("16:05:00", "2026-12-05"), selected: {...selection, date: "2026-12-05"}, data: [...garbage, ...recycling]},
    {data: garbage.map(row => ({...row, estime_s: "23:50", estime_e: "23:51"}))},
  ]) assert.equal(view({now, ...changes}).estimate, null);
});

test("estimate-only visits require a reviewed weekday, exact stop, material, and exclusive published plate", () => {
  const scope = {route,stream:"recycling",plate:"KEH-6336",weekday:5,visits:[stops[2].id]};
  const selected = {...selection,stream:"recycling",estimateScope:scope};
  const trail = [fix(2, "16:10:00", {id:scope.plate})];
  const valid = view({selected,data:recycling,trail});
  assert.deepEqual([valid.estimate.start,valid.estimate.end],["16:13","16:15"]);
  assert.equal(valid.vehicle,null);
  assert.equal(valid.progress,null);
  assert.equal(valid.prediction,undefined);
  assert.equal(scopedCityEstimate([scope],stops[1],date,"recycling"),undefined);
  assert.equal(scopedCityEstimate([scope],stops[2],"2026-12-08","recycling"),undefined);
  assert.equal(scopedCityEstimate([scope],stops[2],date,"general"),undefined);
  assert.equal(scopedCityEstimate([scope],stops[2],date,"recycling"),scope);
  for (const sample of [
    {selected:{...selected,stop:stops[1]},data:recycling},
    {selected:{...selected,stream:"garbage"},data:garbage},
    {selected:{...selected,date:"2026-12-08"},data:recycling,now:localTime("16:10:00","2026-12-08")},
    {selected,data:recycling.map(row => ({...row,car_licence:"SUBSTITUTE"}))},
    {selected,data:[...recycling,{...recycling[2],area:"前鎮區"}]},
    {selected,data:[...recycling,recycling[2]]},
    {selected,data:recycling,meta:{started:localTime("15:59:00")}},
  ]) assert.equal(view({...sample, trail}).estimate,null);
});

test("a fresh fix on a unique active assignment gives a last position; forward successive visits add remaining count", () => {
  const prev = fix(0, "16:08:05"), next = fix(1, "16:10:00");
  assert.ok(view({trail: [next]}).vehicle);
  assert.equal(view({trail: [next]}).progress, null);
  const observed = view({trail: [prev, next]});
  assert.deepEqual(observed.vehicle, next);
  assert.deepEqual(observed.progress, {sequence: 2, stopId: stops[1].id, remaining: 1, passed: false});
  assert.equal(view({selected: {...selection, stop: stops[0]}, trail: [prev, next]}).progress.passed, true);
  const stale = view({trail: [prev, next], now: localTime("16:12:01")});
  assert.ok(stale.estimate);
  assert.equal(stale.vehicle, null);
});

test("a pre-service GPS fix cannot erase a verified position or establish progress across assignments", () => {
  const before = fix(0, "16:04:00"), active = fix(0, "16:05:00");
  const selected = {...selection, stop: stops[0]};
  const result = view({selected, trail: [before, active], now: localTime("16:05:12")});
  assert.deepEqual(result.vehicle, active);
  assert.equal(result.progress, null);
  const overlap = {...garbage[0], area: "前鎮區", trips_name: "2"};
  const ambiguous = view({selected, trail: [before, active], data: [...garbage, overlap], now: localTime("16:05:12")});
  assert.equal(ambiguous.vehicle, null);
});

test("conflicting assignments, partial runs, duplicate coordinates, reverse or implausible movement do not confirm progress", () => {
  const first = fix(0, "16:08:05"), second = fix(1, "16:10:00");
  const overlapping = {...garbage[1], area: "前鎮區", area_name: "三", trips_name: "2"};
  const duplicated = stops.map((row, i) => i !== 2 ? row : {...row, lat: stops[1].lat, lon: stops[1].lon});
  for (const changes of [
    {data: [...garbage, overlapping]},
    {data: garbage.slice(1)},
    {data: [...garbage, {...garbage[1], car_licence: "another"}]},
    {selected: {...selection, routeStops: duplicated}},
    {selected: {...selection, routeStops: stops.map((row, i) => i === 0 ? {...row, lat: null} : row)}},
    {trail: [first, {...second, lat: 22.6}]},
    {trail: [{...first, when: second.when - 1000}, second]},
    {trail: [second, first]},
    {trail: [first, {...second, id: "substitute"}]},
    {trail: [fix(2, "16:09:00"), second]},
    {trail: [first, {...second, route: "different-unit"}]},
    {gpsStatus: "failed"},
    {gpsRows: []},
  ]) {
    const result = view({trail: [first, second], ...changes});
    assert.equal(result.progress, null);
  }
});

test("a qualified model requires a confirmed upstream dwell and gives priority to a usable municipal estimate", () => {
  const stop = {...stops[2], time: "16:19", end_time: "16:22"};
  const routeStops = [...stops.slice(0, 2), stop], selected = {...selection, stop, routeStops};
  const data = [...garbage.slice(0, 2), {...garbage[2], today_s: stop.time, today_e: stop.end_time, estime_s: "", estime_e: ""}];
  const model = {version: 1, area: "kaohsiung", route, stream: "garbage", evaluated_through: "2026-12-03",
    valid_through: "2027-03-03", signature: routeSignature(routeStops, "garbage"),
    bands: {"5–10": {low: -1, high: 1, pairs: [[stops[1].id, stop.id]]}}};
  const trail = [fix(0, "16:08:05"), fix(1, "16:09:15"), fix(1, "16:10:15")];
  const run = (history, rows = data, models = [model]) => {
    const last = history.at(-1), now = last.when;
    return gushanView(selected, receipt(rows, now), {status: "ok", rows: [last]}, history, now, models);
  };
  assert.ok(run(trail.slice(0, 2)).progress);
  assert.equal(run(trail.slice(0, 2)).prediction, undefined);
  assert.deepEqual(run(trail).prediction, {start: "16:17", end: "16:20", observed: trail[1].when});
  assert.equal(run(trail, data, []).prediction, undefined);
  const city = run(trail, [...data.slice(0, 2), {...data[2], estime_s: "16:20", estime_e: "16:21"}]);
  assert.ok(city.estimate);
  assert.equal(city.prediction, undefined);
});


// Kaohsiung EPB response at 14:23 Taiwan time, 4 December 2026. The official
// E81210027 timetable confirms garbage every day at this fixed collection stop.
test("Xiaogang’s independently confirmed fixed stop shows its exact city window and a fresh vehicle at the stop", () => {
  const route = "小港區-配套一-1";
  const stop = {id: "kaohsiung-64656a1ca102b5f69542", district: "小港區", village: "正苓里",
    responsibility: "配套一", run: "1", route_id: route, addr: "康莊路崇文路口", time: "14:20", end_time: "14:40",
    lat: 22.5683695, lon: 120.3519056, route_order_known: false, days: {garbage: [1, 2, 3, 4, 5, 6, 7]}};
  const report = {area: stop.district, village: stop.village, area_name: stop.responsibility, trips_name: "1",
    caption: stop.addr, task: "垃圾", car_licence: "KEP-5815", today_s: "14:20", today_e: "14:40",
    estime_s: "14:20", estime_e: "14:40"};
  const fix = {id: "KEP-5815", route: "1070200420", lat: 22.56828, lon: 120.35222, when: localTime("14:22:48")};
  const selected = {...selection, stop, routeStops: [stop], allowedRoutes: [route], allowedStreams: ["garbage"]};
  const now = localTime("14:23:13");
  const replay = (changes = {}) => view({selected, data: [report], trail: [fix], now, ...changes});
  const result = replay();
  assert.deepEqual(result.estimate, {start: "14:20", end: "14:40", received: now, undated: true});
  assert.deepEqual(result.vehicle, fix);
  assert.equal(result.progress, null);
  assert.equal(result.prediction, undefined);
  for (const changes of [
    {data: [report, {...report, area: "鼓山區", caption: "別點"}]},
    {data: [report, {...report, caption: "別點", car_licence: "other"}]},
    {selected: {...selected, routeStops: [stop, {...stop, id: "nearby", addr: "別點"}]}},
    {trail: [{...fix, lat: 22.6}]},
    {trail: [{...fix, id: "another truck"}], gpsRows: [fix]},
    {now: localTime("14:25:00")},
  ]) assert.equal(replay(changes).vehicle, null);
  assert.equal(replay({now: localTime("14:41:00")}).estimate, null);
  assert.equal(replay({selected: {...selected, stream: "recycling", stop: {...stop, days: {recycling: [5]}}},
    data: [{...report, task: "資收"}]}).estimate, null);
});
