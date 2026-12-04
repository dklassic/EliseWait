// A Tainan linid identifies the reporting vehicle in the sampled feed. The
// separate bureau timetable supplies the regular plate and the trip's visits.
import {attach, pause, permitted} from "./gps.js";
import {distance} from "./stop-schedules.js";
import {weekday} from "./common.js";
import {at, minute} from "./arrival-estimator.js";
import {consecutiveFixes} from "./run-observations.js";

const taiwanDay = t => new Date(t + 480 * minute).toISOString().slice(0, 10);
const clock = s => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const street = s => typeof s === "string" ? s.normalize("NFKC").replace(/\s/g, "") : "";

export function tainanAssignments(area, date) {
  if (area.id !== "tainan") return [];
  // Older bundles stored the single North District assignment as an object.
  const records = area.assigned_trips ?? (area.assigned_trip ? [{...area.assigned_trip, enabled: true}] : []);
  return records.filter(trip => trip.enabled === true && typeof trip.plate === "string" && trip.plate.trim() &&
    Array.isArray(trip.visits) && trip.visits.length && trip.visits.every(v => v && clock(v.start) && clock(v.end)) &&
    Array.isArray(trip.weekdays) &&
    [date, trip.reviewed, trip.review_until].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) &&
    date >= trip.reviewed && date <= trip.review_until && trip.weekdays.includes(weekday(date)));
}

export function tainanTrip(area, selected, routeStops, date) {
  const trips = tainanAssignments(area, date);
  const candidates = trips.filter(trip => selected.route_id === trip.route_id && selected.district === trip.district &&
    trip.visits.some(v => v.stop === selected.id));
  if (candidates.length !== 1) return null;
  const trip = candidates[0];
  // The same plate can work separate departures. Simultaneous assignments
  // cannot establish which run the vehicle is serving.
  const overlaps = other => at(date, other.visits[0].start) <= at(date, trip.visits.at(-1).end) + 4 * minute &&
    at(date, trip.visits[0].start) <= at(date, other.visits.at(-1).end) + 4 * minute;
  if (trips.some(other => other !== trip && other.plate === trip.plate && overlaps(other))) return null;
  const stops = [];
  for (const [i, visit] of trip.visits.entries()) {
    const seq = trip.first_sequence + i;
    const matches = routeStops.filter(r => r.sequence === seq && r.route_id === trip.route_id && r.district === trip.district);
    const row = matches[0];
    if (matches.length !== 1 || row.id !== visit.stop || row.time !== visit.start ||
        !clock(visit.start) || !clock(visit.end) || visit.start > visit.end ||
        (i && trip.visits[i - 1].end > visit.start) ||
        !street(visit.address) || !street(row.addr).includes(street(visit.address)) ||
        ![row.lat, row.lon, visit.lat, visit.lon].every(Number.isFinite) ||
        distance(row.lat, row.lon, visit.lat, visit.lon) > 15 ||
        !row.days?.garbage?.includes(weekday(date))) return null;
    stops.push({...row, end_time: visit.end});
  }
  return {...trip, stops};
}

function atVisit(trip, date, fix) {
  // Verify place and time independently of the static plate assignment. The same
  // truck also reports from its depot, other trips and non-service locations.
  if (fix.id !== trip.plate || taiwanDay(fix.when) !== date) return null;
  const near = trip.stops.filter(r => distance(fix.lat, fix.lon, r.lat, r.lon) <= 60);
  if (near.length !== 1) return null;
  const row = near[0];
  return fix.when >= at(date, row.time) - 2 * minute && fix.when < at(date, row.end_time) + 2 * minute ? row : null;
}

export function tainanObservation(trip, selected, date, history, now, intervalSeconds) {
  if (!trip?.stops.some(r => r.id === selected.id) || date !== taiwanDay(now) || !history.length) return null;
  const last = history.at(-1);
  if (last.when > now || now - last.when > 2 * minute) return null;
  const visit = atVisit(trip, date, last);
  if (!visit) return null;
  const located = {vehicle: last, progress: null};
  let newer = last;
  for (let i = history.length - 2; i >= 0; i--) {
    const prior = history[i];
    if (!consecutiveFixes(prior, newer, intervalSeconds)) return null;
    const previous = atVisit(trip, date, prior);
    if (!previous || visit.sequence - previous.sequence > 1) return located;
    if (previous.sequence > visit.sequence) return null;
    if (previous.sequence + 1 === visit.sequence) {
      if (trip.ordered_progress === false) return located;
      const remaining = selected.sequence - visit.sequence;
      return {vehicle: last, progress: {sequence: visit.sequence, stopId: visit.id,
        remaining: Math.max(0, remaining), passed: remaining < 0}};
    }
    newer = prior;
  }
  return located;
}

export function watchTainanVisit({trip, gps, stop, date, stream}, update) {
  if (!trip || stream !== "general" || gps?.adapter !== "tainan_positions" || !permitted(gps)) {
    update({status: "unavailable"});
    return () => {};
  }
  const opens = at(date, trip.stops[0].time) - 2 * minute;
  const closes = at(date, trip.stops.at(-1).end_time) + 2 * minute;
  let timer, subscribed = false, current = {}, history = [], newest;
  function receive(next) {
    current = next;
    const fix = next.rows?.find(r => r.id === trip.plate);
    if (!["ok", "loading"].includes(next.status) || !fix) history = [];
    else if (next.status === "ok") {
      if (!newest || fix.when > newest.when) {
        newest = fix;
        history = history.filter(r => r.when >= fix.when - 15 * minute);
        if (atVisit(trip, date, fix)) history.push(fix);
        else history = [];
      } else if (fix.when < newest.when || fix.lat !== newest.lat || fix.lon !== newest.lon || fix.route !== newest.route)
        history = [];
    }
    render();
  }
  function render() {
    clearTimeout(timer);
    const now = Date.now();
    if (taiwanDay(now) !== date || now < opens || now >= closes) {
      if (subscribed) pause();
      subscribed = false;
      history = [];
      newest = null;
      update({status: "scheduled"});
    } else if (!subscribed) {
      subscribed = true;
      attach(gps, receive);
      return;
    } else {
      const seen = tainanObservation(trip, stop, date, history, now, gps.min_interval_seconds);
      update({status: current.status, ...seen});
    }
    if (!document.hidden && taiwanDay(now) === date && now < closes) {
      const until = now < opens ? opens : Math.min(now + 15000, closes);
      timer = setTimeout(render, until - now);
    }
  }
  document.addEventListener("visibilitychange", render);
  render();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", render);
    if (subscribed) pause();
  };
}
