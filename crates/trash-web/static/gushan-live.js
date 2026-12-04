// The city publishes an undated list of today's scheduled and estimated windows.
// Keep its receipt time independent of the vehicle's GPS timestamp.
import {attach, pause, createPoller, freshObservation, permitted} from "./gps.js";
import {weekday} from "./common.js";
import {distance} from "./stop-schedules.js";
import approvedModels from "./arrival-models.json" with {type: "json"};
import {arrivalPrediction} from "./arrival-estimator.js";
import {consecutiveFixes} from "./run-observations.js";

const minute = 60000;
const estimateAdapters = new Set(["kaohsiung_estimates"]);
const noLive = status => ({status, estimate: null, vehicle: null, progress: null});
const serviceDate = when => new Date(when + 8 * 60 * minute).toISOString().slice(0, 10);
const clean = value => typeof value === "string" ? value.trim() : "";
const key = fields => JSON.stringify(fields);
const runKey = (stop, stream) => key([stop.district, stop.responsibility, stop.run,
  stream === "garbage" ? "垃圾" : "資收"]);
const staticKey = row => key([row.village, row.addr, row.time, row.end_time]);

function clock(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
}

function timeOn(date, time) {
  return Date.parse(date + "T00:00:00+08:00") + clock(time) * minute;
}

function windowTimes(start, end) {
  const first = clock(start), last = clock(end);
  return Number.isFinite(first) && last >= first;
}

// Index allowlisted visits and retain assignment spans for every city run sharing a plate.
// An assignment elsewhere in the city can overlap this run, even when this district's stops all match.
export function indexGushanEstimates(payload, allowedRoutes) {
  if (payload?.success !== true || payload.errorCode !== 0 || !Array.isArray(payload.data))
    throw Error("Unrecognized Kaohsiung arrival response");
  const runs = new Map(), assignments = new Map();
  let valid = 0;
  for (const raw of payload.data) {
    if (!raw || typeof raw !== "object") continue;
    const area = clean(raw.area), responsibility = clean(raw.area_name), trip = clean(raw.trips_name);
    const task = clean(raw.task), start = clean(raw.today_s), end = clean(raw.today_e);
    if (!area || !responsibility || !trip || !task || !windowTimes(start, end)) continue;
    valid++;
    const run = key([area, responsibility, trip, task]);
    const plate = clean(raw.car_licence), etaStart = clean(raw.estime_s), etaEnd = clean(raw.estime_e);
    const validEstimate = windowTimes(etaStart, etaEnd);
    if (plate) {
      if (!assignments.has(plate)) assignments.set(plate, new Map());
      const plateRuns = assignments.get(plate);
      const span = plateRuns.get(run) || {start: Infinity, end: -Infinity};
      span.start = Math.min(span.start, clock(start), validEstimate ? clock(etaStart) : Infinity);
      span.end = Math.max(span.end, clock(end), validEstimate ? clock(etaEnd) : -Infinity);
      plateRuns.set(run, span);
    }
    if (allowedRoutes && !allowedRoutes.includes([area, responsibility, trip].join("-"))) continue;
    if (!runs.has(run)) runs.set(run, new Map());
    const visits = runs.get(run);
    const visit = key([clean(raw.village), clean(raw.caption), start, end]);
    // Keep duplicate keys ambiguous even if the publisher repeats the same plate.
    visits.set(visit, visits.has(visit) ? null : {plate, start: etaStart, end: etaEnd, validEstimate});
  }
  if (payload.data.length && !valid) throw Error("No valid Kaohsiung arrival records");
  return {runs, assignments};
}

function allowedDay(stop, date, stream) {
  const days = stop.days?.[stream];
  return Array.isArray(days) && days.includes(weekday(date));
}

export function scopedCityEstimate(scopes, stop, date, stream) {
  const material = stream === "general" ? "garbage" : stream;
  return scopes?.find(scope => scope.route === stop.route_id && scope.stream === material &&
    (!scope.reviewed_on || date >= scope.reviewed_on) && scope.weekday === weekday(date) &&
    allowedDay(stop, date, material) && scope.visits.includes(stop.id));
}

// A reviewed city window can be displayed independently of vehicle tracking.
// Keep the entire forecast inside one citywide assignment for the reviewed plate.
export function exclusiveCityWindow(stop, stream, city, plate) {
  const target = reportedGushanVisit(stop, stream, city);
  if (!plate || target?.plate !== plate || !target.validEstimate) return false;
  const start = clock(target.start), end = clock(target.end);
  if (start < clock(stop.time) - 60 || end > clock(stop.end_time) + 60) return false;
  return soleCityAssignmentDuring(stop, stream, city, plate, start, end);
}

export function soleCityAssignmentDuring(stop, stream, city, plate, start, end) {
  const run = runKey(stop, stream), spans = city.assignments.get(plate);
  const own = spans?.get(run);
  return !!own && start >= own.start && end < own.end + 1 &&
    [...spans].every(([id, other]) => id === run || end < other.start - 2 || start > other.end + 2);
}

function previewPeriod(selection) {
  const {stop, date, routeStops, stream, allowedRoutes} = selection;
  if (!stop || !allowedRoutes?.includes(stop.route_id) ||
      !(selection.allowedStreams || ["garbage", "recycling"]).includes(stream) ||
      !allowedDay(stop, date, stream)) return false;
  if (!routeStops.length || !routeStops.some(row => row.id === stop.id)) return false;
  if (selection.estimateScope && !scopedCityEstimate([selection.estimateScope], stop, date, stream)) return false;
  // A register without published sequence only supports the selected stop’s service period.
  const ordered = !selection.estimateScope && stop.route_order_known !== false && stop.route_complete !== false;
  const first = ordered ? routeStops[0] : stop, last = ordered ? routeStops.at(-1) : stop;
  return [timeOn(date, first.time) - 60 * minute, timeOn(date, last.end_time) + 30 * minute];
}

export function inGushanPreviewPeriod(selection, now) {
  const period = previewPeriod(selection);
  return period && serviceDate(now) === selection.date && now >= period[0] && now <= period[1];
}

function validReceipt(state, now, date, maxAge) {
  if (!state.rows?.runs || !Number.isFinite(state.received) || !Number.isFinite(state.started) ||
      state.started > state.received || state.received > now || now - state.started >= maxAge ||
      serviceDate(state.started) !== date || serviceDate(state.received) !== date) return false;
  // The city currently exposes neither Date nor Age to cross-origin clients.
  if (state.responseDate != null) {
    const when = Date.parse(state.responseDate);
    if (!Number.isFinite(when) || serviceDate(when) !== date ||
        when > now + minute || now - when >= maxAge) return false;
  }
  if (state.responseAge != null) {
    const age = Number(state.responseAge);
    if (!Number.isFinite(age) || age < 0 || age * 1000 + now - state.received >= maxAge) return false;
  }
  return true;
}

function orderedVisits(stops, matches, plate, stream, date) {
  const eligible = stops.filter(row => allowedDay(row, date, stream));
  if (matches.size !== eligible.length || eligible.length < 2) return null;
  const seen = new Set(), points = new Set();
  for (const [i, row] of eligible.entries()) {
    const id = staticKey(row), point = key([row.lat, row.lon]);
    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon) || seen.has(id) || points.has(point) ||
        !Number.isSafeInteger(row.sequence) || !windowTimes(row.time, row.end_time) ||
        matches.get(id)?.plate !== plate || (i && (row.sequence <= eligible[i - 1].sequence ||
        clock(row.time) < clock(eligible[i - 1].end_time)))) return null;
    seen.add(id);
    points.add(point);
  }
  return eligible;
}

function anchor(fix, ordered, visits, date) {
  // Looping streets and close/repeated coordinates can put a fix beside more than one visit.
  const near = ordered.filter(row => distance(row.lat, row.lon, fix.lat, fix.lon) <= 45);
  if (!near.length) return undefined; // Outside all stop radii. An ambiguous or out-of-window stop returns null.
  if (near.length !== 1) return null;
  const row = near[0], reported = visits.get(staticKey(row));
  const first = reported.validEstimate ? reported.start : row.time;
  const last = reported.validEstimate ? reported.end : row.end_time;
  return fix.when >= timeOn(date, first) - 8 * minute && fix.when <= timeOn(date, last) + 8 * minute ? row : null;
}

function assignedAtTime(city, plate, run, date, when) {
  const spans = city.assignments.get(plate);
  const currentMinute = (when - timeOn(date, "00:00")) / minute;
  const active = spans?.get(run);
  if (!active || currentMinute < active.start || currentMinute > active.end + 8) return false;
  for (const [id, span] of spans) {
    if (id !== run && currentMinute >= span.start - 2 && currentMinute <= span.end + 2) return false;
  }
  return true;
}

// On a fixed collection stop with no verified route sequence, the city can still
// identify the truck at that exact stop during its own published service window.
function atSelectedStop(selection, city, run, visits, target, fix, now) {
  const {stop, routeStops, date, gps} = selection;
  if (!fix || fix.id !== target.plate || fix.when > now || !freshObservation(fix, gps.min_interval_seconds, now) ||
      serviceDate(fix.when) !== date || !assignedAtTime(city, target.plate, run, date, fix.when) ||
      [...visits.values()].some(row => !row || row.plate !== target.plate)) return null;
  const start = timeOn(date, target.validEstimate ? target.start : stop.time);
  const end = timeOn(date, target.validEstimate ? target.end : stop.end_time);
  if (start < timeOn(date, stop.time) - 60 * minute || end > timeOn(date, stop.end_time) + 60 * minute ||
      fix.when < start || fix.when >= end + minute || now >= end + minute) return null;
  const nearby = routeStops.filter(row => Number.isFinite(row.lat) && Number.isFinite(row.lon) &&
    distance(row.lat, row.lon, fix.lat, fix.lon) <= 45);
  return nearby.length === 1 && nearby[0].id === stop.id ? fix : null;
}

export function namesStop(fix, stop) {
  const label = fix.address?.trim();
  return label === stop.addr || label === stop.village + " " + stop.addr;
}

// The garbage pilot's public GPS sometimes names the street between two stops.
// Use that statement and the measured coordinates only. Never generate a vehicle position.
function recentDeparture(fixes, ordered, anchorAt, assignedAt, interval, nextStopFix) {
  const last = fixes.at(-1);
  let start = fixes.length - 1;
  while (start > 0 && anchorAt(fixes[start]) === undefined) {
    const before = fixes[start - 1];
    if (last.when - before.when > 3 * minute || !assignedAt(before.when) ||
        !consecutiveFixes(before, fixes[start], interval)) return null;
    start--;
  }
  const from = anchorAt(fixes[start]), to = from && ordered[ordered.indexOf(from) + 1];
  if (!to || start === fixes.length - 1) return null;
  if (!namesStop(fixes[start], from)) return null;
  // Once both stops have been independently observed, a report on either named
  // street can support their order within one consecutive-fix interval.
  if (nextStopFix && (anchorAt(nextStopFix) !== to || !namesStop(nextStopFix, to) ||
      !consecutiveFixes(fixes[start], nextStopFix, interval))) return null;
  const span = distance(from.lat, from.lon, to.lat, to.lon);
  if (span > 1000) return null;
  const meters = (stop, fix) => distance(stop.lat, stop.lon, fix.lat, fix.lon);
  let away = meters(from, fixes[start]), remaining = meters(to, fixes[start]);
  const movement = fixes.slice(start + 1);
  if (nextStopFix) movement.push(nextStopFix);
  for (const fix of movement) {
    if (fix !== nextStopFix) {
      const street = fix.address?.trim().match(/^高雄市鼓山區\s+([\p{Script=Han}]{1,12}(?:路|街|大道))$/u)?.[1];
      if (!street) return null;
      const onFrom = from.addr.startsWith(street), onTo = to.addr.startsWith(street);
      if (nextStopFix ? !(onFrom || onTo) : !(onFrom && onTo)) return null;
    }
    const nextAway = meters(from, fix), nextRemaining = meters(to, fix);
    // A 15 m gain at both ends excludes jitter/reversals. The 30 m excess rejects detours.
    if (nextAway - away < 15 || remaining - nextRemaining < 15 || nextAway + nextRemaining > span + 30) return null;
    away = nextAway;
    remaining = nextRemaining;
  }
  return {stop: from, index: start};
}

function progressFromTrail(selection, city, run, visits, target, fixes, now, allowStreetAdvance = true) {
  const {routeStops, stream, date, stop, gps} = selection;
  const ordered = orderedVisits(routeStops, visits, target.plate, stream, date);
  const last = fixes.at(-1);
  if (!ordered || !last || fixes.some(fix => fix.id !== target.plate) || !freshObservation(last, gps.min_interval_seconds, now) ||
      last.when > now || serviceDate(last.when) !== date) return null;
  const targetIndex = ordered.findIndex(row => row.id === stop.id);
  if (targetIndex < 0) return null;
  const assignedAt = when => assignedAtTime(city, target.plate, run, date, when);
  if (!assignedAt(last.when)) return null;
  const anchorAt = fix => anchor(fix, ordered, visits, date);
  const latestStop = anchorAt(last);
  // Other ordered runs and streams need their own field evidence.
  const streetPilot = stop.route_id === "鼓山區-三-1" && stream === "garbage" && last.route;
  const departure = latestStop === undefined && streetPilot
    ? recentDeparture(fixes, ordered, anchorAt, assignedAt, gps.min_interval_seconds) : null;
  const at = latestStop || departure?.stop;
  if (!at) return null;
  const located = {vehicle: last, progress: null};
  if (departure) located.previousStop = at.addr;
  // Require an uninterrupted forward pair of fixes on distinct stops. Later
  // observations at the same stop may keep that already established progress.
  const anchorIndex = departure?.index ?? fixes.length - 1;
  let newer = fixes[anchorIndex];
  let firstNear = newer;
  let stationary = true;
  for (let i = anchorIndex - 1; i >= 0; i--) {
    const prior = fixes[i];
    // The current fix already matches the assigned run at one stop. An earlier
    // fix outside that assignment cannot establish direction across its boundary.
    if (!assignedAt(prior.when)) return located;
    if (!consecutiveFixes(prior, newer, gps.min_interval_seconds) ||
        last.when - prior.when > 6 * minute) return null;
    let prev = anchorAt(prior);
    let bridged = false;
    if (!prev) {
      if (prev === null || !allowStreetAdvance || !streetPilot || departure ||
          !fixes.slice(i + 1).every(fix => namesStop(fix, at))) return located;
      const approach = recentDeparture(fixes.slice(0, i + 1), ordered, anchorAt, assignedAt, gps.min_interval_seconds, firstNear);
      if (!approach) return located;
      // Verify that the earlier stop also survived the normal assignment and direction checks
      // on the evidence available at its own timestamp. Only directly observed endpoints count.
      const originTrail = fixes.slice(0, approach.index + 1);
      if (!progressFromTrail(selection, city, run, visits, target, originTrail, originTrail.at(-1).when, false)) return located;
      prev = approach.stop;
      bridged = true;
    }
    if (prev.sequence > at.sequence) return null;
    if (prev.sequence < at.sequence) {
      const index = ordered.indexOf(at);
      if (departure || ordered.indexOf(prev) + 1 !== index) return located;
      const result = {vehicle: last, progress: {stopId: at.id, sequence: at.sequence,
        remaining: Math.max(0, targetIndex - index), passed: index > targetIndex}};
      // A pair of near points only confirms direction. A dwell following entry
      // supplies the same upstream anchor definition used in the evaluation.
      if (!bridged && stationary && last.when - firstNear.when >= 45 * 1000)
        result.dwell = {stop: at, observed: firstNear.when};
      return result;
    }
    stationary &&= distance(last.lat, last.lon, prior.lat, prior.lon) <= 20;
    firstNear = prior;
    newer = prior;
  }
  return located;
}

export function gushanView(selection, estimates, vehicles, trail, now, models = approvedModels) {
  if (!inGushanPreviewPeriod(selection, now)) return noLive("scheduled");
  if (!["ok", "loading"].includes(estimates.status)) return noLive(estimates.status || "loading");
  const {stop, date, stream, arrivals} = selection;
  if (!validReceipt(estimates, now, date, arrivals.min_interval_seconds * 1000))
    return noLive(estimates.status === "loading" ? "loading" : "scheduled");
  const run = runKey(stop, stream);
  const city = estimates.rows, visits = city.runs.get(run);
  // An undated response carrying a recycling visit on the wrong weekday can
  // be a prior day's fleet snapshot. Suppress its garbage windows as well.
  const recycling = city.runs.get(runKey(stop, "recycling"));
  if (recycling && selection.routeStops.some(row =>
    !allowedDay(row, date, "recycling") && recycling.has(staticKey(row)))) return noLive("scheduled");
  const target = visits?.get(staticKey(stop));
  if (target === null || selection.routeStops.filter(row => staticKey(row) === staticKey(stop)).length !== 1)
    return noLive("ambiguous");
  if (!target?.plate) return noLive("unassigned");
  if (selection.estimateScope && !exclusiveCityWindow(stop, stream, city, selection.estimateScope.plate))
    return noLive("scheduled");
  const result = noLive("ok");
  const start = timeOn(date, target.start), end = timeOn(date, target.end);
  if (target.validEstimate && start >= timeOn(date, stop.time) - 60 * minute &&
      end <= timeOn(date, stop.end_time) + 60 * minute && end + minute > now)
    result.estimate = {start: target.start, end: target.end, received: estimates.received, undated: true};
  if (selection.estimateScope) return result.estimate ? result : noLive("scheduled");
  if (["ok", "loading"].includes(vehicles.status) && vehicles.rows?.some(fix => fix.id === target.plate)) {
    const ordered = stop.route_order_known !== false && stop.route_complete !== false;
    if (!ordered)
      result.vehicle = atSelectedStop(selection, city, run, visits, target, trail.at(-1), now);
    const progress = ordered && progressFromTrail(selection, city, run, visits, target, trail, now);
    if (progress) {
      result.vehicle = progress.vehicle;
      result.progress = progress.progress;
      if (progress.previousStop) result.previousStop = progress.previousStop;
      if (!result.estimate && progress.dwell && models.length)
        result.prediction = arrivalPrediction(models, {...selection, area: "kaohsiung"},
          progress.dwell.stop, progress.dwell.observed, now);
    }
  }
  if (!result.vehicle && !result.estimate) return noLive("scheduled");
  return result;
}

export function reportedGushanVisit(stop, stream, city) {
  return city?.runs?.get(runKey(stop, stream))?.get(staticKey(stop));
}

// A viewer retains only fixes actually delivered while this visit is open.
export function gushanObservationHistory() {
  let trail = [], newest;
  return ({stop, stream, gps}, estimates, vehicles, now) => {
    const assigned = reportedGushanVisit(stop, stream, estimates.rows)?.plate;
    const fix = vehicles.rows?.find(row => row.id === assigned);
    if (!assigned || !fix || !["ok", "loading"].includes(vehicles.status) ||
        !["ok", "loading"].includes(estimates.status) || !freshObservation(fix, gps.min_interval_seconds, now)) {
      trail = [];
    } else if (vehicles.status === "ok") {
      trail = trail.filter(row => row.id === assigned && row.when >= now - 6 * minute);
      if (!newest || newest.id !== fix.id || fix.when > newest.when) {
        newest = fix;
        trail.push(fix);
      } else if (fix.when < newest.when || fix.lon !== newest.lon || fix.lat !== newest.lat ||
          fix.route !== newest.route || fix.address !== newest.address)
        trail = [];
    }
    return trail;
  };
}

let arrivalPoller, activeCleanup;
export function watchGushanVisit(options, onUpdate) {
  activeCleanup?.();
  const selection = {...options, stream: options.stream === "general" ? "garbage" : options.stream,
    routeStops: (options.routeStops || []).filter(row => row.route_id === options.stop?.route_id)
      .sort((a, b) => a.sequence - b.sequence)};
  const {gps, arrivals, stop, date} = selection;
  if (!stop || !selection.allowedRoutes?.includes(stop.route_id) || arrivals?.adapter !== "kaohsiung_estimates" ||
      !permitted(arrivals, window.location, estimateAdapters)) {
    onUpdate(noLive("unavailable"));
    return () => {};
  }
  // The city returns the entire 5.5 MB arrival file even for one selected stop.
  arrivalPoller ??= createPoller(window, {decode: payload => indexGushanEstimates(payload, selection.cityRoutes || selection.allowedRoutes),
    supported: estimateAdapters, timeoutMs:60_000});
  let estimates = {}, vehicles = {}, trail = [], observe = gushanObservationHistory();
  let subscribed = false, closed = false, timer;
  function render() {
    if (!closed) onUpdate(gushanView(selection, estimates, vehicles, trail, Date.now()));
  }
  function update() {
    if (!selection.estimateScope) trail = observe(selection, estimates, vehicles, Date.now());
    render();
  }
  function unsubscribe() {
    if (subscribed) { arrivalPoller.pause(); if (!selection.estimateScope && gps?.adapter === "kaohsiung_positions") pause(); }
    subscribed = false;
    trail = [];
    observe = gushanObservationHistory();
    estimates = {};
    vehicles = {};
  }
  function refresh() {
    clearTimeout(timer);
    if (closed) return;
    const now = Date.now();
    if (inGushanPreviewPeriod(selection, now)) {
      if (!subscribed) {
        subscribed = true;
        arrivalPoller.attach(arrivals, next => { estimates = next; update(); });
        if (!selection.estimateScope && gps?.adapter === "kaohsiung_positions") attach(gps, next => { vehicles = next; update(); });
      }
      render();
    } else {
      unsubscribe();
      onUpdate(noLive("scheduled"));
    }
    const period = previewPeriod(selection);
    if (!document.hidden && date === serviceDate(now) && period && now <= period[1]) {
      const delay = now < period[0] ? period[0] - now : Math.min(15000 - now % 15000, period[1] + 1 - now);
      timer = setTimeout(refresh, delay);
    }
  }
  function cleanup() {
    closed = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
    unsubscribe();
    if (activeCleanup === cleanup) activeCleanup = null;
  }
  activeCleanup = cleanup;
  document.addEventListener("visibilitychange", refresh);
  refresh();
  return cleanup;
}
