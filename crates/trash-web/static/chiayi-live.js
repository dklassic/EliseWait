// The Ministry names the assigned plate. The city fleet separately reports the
// service number, village and vehicle location, with no arrival or dwell event.
import {at, minute} from "./arrival-estimator.js";
import {weekday} from "./common.js";
import {attach, pause, permitted} from "./gps.js";
import {distance} from "./stop-schedules.js";

const grace = 10 * minute;
const maxAge = 8 * minute;

export function chiayiVisit(area, row, date, stream) {
  const trip = area?.chiayi_trip;
  if (area?.id !== "chiayi-city" || !trip || stream !== "general" || date < trip.reviewed || date > trip.review_until ||
      row.route_id !== trip.route_id || row.route !== trip.route_label || row.source_url !== trip.source_url ||
      !row.days?.garbage?.includes(weekday(date))) return null;
  const stop = trip.stops.find(ref => ref.id === row.id && ref.addr === row.addr && ref.time === row.time);
  if (!stop) return null;
  const scheduled = at(date, row.time);
  return {trip, stop, opens: scheduled - grace, closes: scheduled + grace};
}

export function chiayiObservation(visit, rows, now) {
  if (!visit || !Number.isFinite(now) || now < visit.opens || now >= visit.closes) return null;
  const {trip, stop} = visit;
  const assigned = rows.filter(fix => fix.id === trip.plate || fix.route === trip.service);
  if (assigned.length !== 1) return null;
  const fix = assigned[0];
  if (fix.id !== trip.plate || fix.route !== trip.service || fix.address?.replace(/\s/g, "") !== stop.locality ||
      !Number.isFinite(fix.when) || fix.when > now || now - fix.when >= maxAge ||
      fix.when < visit.opens || fix.when >= visit.closes) return null;
  return stop.points.some(([lat, lon]) => distance(lat, lon, fix.lat, fix.lon) <= 30)
    ? {vehicle: fix, nearStreet: stop.addr} : null;
}

export function watchChiayiVisit(visit, gps, update) {
  if (gps?.adapter !== "chiayi_city_positions" || !permitted(gps)) {
    update({status: "unavailable"});
    return () => {};
  }
  let timer, listening = false, report = {};
  function render() {
    clearTimeout(timer);
    const now = Date.now();
    if (now < visit.opens || now >= visit.closes || document.hidden || !navigator.onLine) {
      if (listening) pause();
      report = {};
      listening = false;
      update({status: document.hidden ? "paused" : !navigator.onLine ? "offline" : "scheduled"});
      if (!document.hidden && navigator.onLine && now < visit.opens) timer = setTimeout(render, visit.opens - now);
      return;
    }
    if (!listening) {
      listening = true;
      attach(gps, next => { report = next; render(); });
      return;
    }
    const sighting = report.status === "ok" && chiayiObservation(visit, report.rows, now);
    update({status: report.status, ...sighting});
    const until = sighting ? Math.min(visit.closes, sighting.vehicle.when + maxAge) : visit.closes;
    timer = setTimeout(render, until - now);
  }
  document.addEventListener("visibilitychange", render);
  window.addEventListener("online", render);
  window.addEventListener("offline", render);
  render();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", render);
    window.removeEventListener("online", render);
    window.removeEventListener("offline", render);
    if (listening) pause();
  };
}
