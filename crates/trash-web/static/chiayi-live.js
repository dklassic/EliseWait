// The Ministry names the assigned plate. The city fleet separately reports the
// service number, village and vehicle location, with no arrival or dwell event.
import {at, minute} from "./arrival-estimator.js";
import {weekday} from "./common.js";
import {attach, pause, permitted} from "./gps.js";
import {distance} from "./stop-schedules.js";

const grace = 10 * minute;
const maxAge = 8 * minute;

export function chiayiTrips(area) {
  return [area?.chiayi_trip, area?.chiayi_street_trip].filter(Boolean);
}

export function chiayiVisit(area, row, date, stream) {
  const trip = chiayiTrips(area).find(entry => entry.route_id === row.route_id);
  const day = weekday(date);
  if (area?.id !== "chiayi-city" || !trip || stream !== "general" || date < trip.reviewed || date > trip.review_until ||
      row.route !== trip.route_label || row.source_url !== trip.source_url || !row.days?.garbage?.includes(day)) return null;
  const stop = trip.stops.find(ref => ref.id === row.id && ref.addr === row.addr && ref.time === row.time);
  if (!stop) return null;
  if (trip === area.chiayi_street_trip) {
    if (!trip.enabled || !trip.weekdays.includes(day) || !stop.point || row.sequence !== stop.sequence ||
        row.district !== trip.district || row.point_basis !== "road_intersection" || row.point_source_url !== trip.sources[0] ||
        row.lat !== stop.point[0] || row.lon !== stop.point[1]) return null;
    return {trip, stop, street:true, opens:at(date, trip.stops[0].time), closes:at(date, stop.time) + grace};
  }
  const scheduled = at(date, row.time);
  return {trip, stop, opens: scheduled - grace, closes: scheduled + grace};
}

function onReviewedStreet(trip, fix) {
  const caption = fix.address?.replace(/\s/g, "");
  const near = ([lat, lon]) => distance(lat, lon, fix.lat, fix.lon) <= 30;
  if (near(trip.entry_point) && caption === "嘉義市" + trip.district + "縣159" + trip.entrance) return true;
  return caption === "嘉義市" + trip.district + trip.street && fix.lat <= trip.entry_point[0] &&
    fix.lat >= trip.stops.at(-1).point[0] && (trip.street_points.some(near) || trip.stops.some(ref => ref.point && near(ref.point)));
}

export function chiayiObservation(visit, rows, now, previous) {
  if (!visit || !Number.isFinite(now) || now < visit.opens || now >= visit.closes || !Array.isArray(rows)) return null;
  const {trip, stop} = visit;
  const assigned = rows.filter(fix => fix.id === trip.plate || fix.route === trip.service);
  if (assigned.length !== 1) return null;
  const fix = assigned[0];
  if (fix.id !== trip.plate || fix.route !== trip.service || ![fix.when, fix.lat, fix.lon].every(Number.isFinite) ||
      fix.when > now || now - fix.when >= maxAge || fix.when < visit.opens || fix.when >= visit.closes) return null;
  if (!visit.street) {
    return fix.address?.replace(/\s/g, "") === stop.locality && stop.points.some(([lat, lon]) => distance(lat, lon, fix.lat, fix.lon) <= 30)
      ? {vehicle: fix, nearStreet: stop.addr} : null;
  }
  if (!onReviewedStreet(trip, fix)) return null;
  const offset = (fix.lat - stop.point[0]) * 111200;
  const nearCrossing = distance(...stop.point, fix.lat, fix.lon) <= 40;
  const crossingPosition = nearCrossing ? "near" : offset > 40 ? "north" : offset < -40 ? "south" : "street";
  const current = {vehicle:fix, crossingPosition};
  if (!previous || previous.id !== trip.plate || previous.route !== trip.service ||
      ![previous.lat, previous.lon, previous.when].every(Number.isFinite) ||
      previous.when < visit.opens || !onReviewedStreet(trip, previous)) return current;
  const gap = fix.when - previous.when;
  if (gap < 0 || gap === 0 && (previous.lat !== fix.lat || previous.lon !== fix.lon)) return null;
  if (gap === 0 || gap > 7 * minute) return current;
  const southMetres = (previous.lat - fix.lat) * 111200;
  const travelled = distance(previous.lat, previous.lon, fix.lat, fix.lon);
  if (southMetres < -30 || travelled > 700 || travelled > 8 * gap / 1000 + 10) return null;
  return southMetres > 40 ? {...current, southbound:true, previousVehicle:previous} : current;
}

export function watchChiayiVisit(visit, gps, update) {
  if (gps?.adapter !== "chiayi_city_positions" || !permitted(gps)) {
    update({status: "unavailable"});
    return () => {};
  }
  let timer, listening = false, report = {}, prior, sighting, rejectedAt = -Infinity;
  function render() {
    clearTimeout(timer);
    const now = Date.now();
    if (now < visit.opens || now >= visit.closes || document.hidden || !navigator.onLine) {
      if (listening) pause();
      report = {};
      prior = sighting = undefined;
      rejectedAt = -Infinity;
      listening = false;
      update({status: document.hidden ? "paused" : !navigator.onLine ? "offline" : "scheduled"});
      if (!document.hidden && navigator.onLine && now < visit.opens) timer = setTimeout(render, visit.opens - now);
      return;
    }
    if (!listening) {
      listening = true;
      attach(gps, next => {
        report = next;
        if (next.status === "ok") {
          const observation = chiayiObservation(visit, next.rows, Date.now(), prior);
          if (observation && observation.vehicle.when > rejectedAt) {
            if (prior?.when !== observation.vehicle.when || !sighting) sighting = observation;
            prior = observation.vehicle;
          } else {
            // A conflicting, unassigned, or off-street batch breaks the history.
            const related = next.rows.filter(fix => fix.id === visit.trip.plate || fix.route === visit.trip.service);
            for (const fix of related) if (Number.isFinite(fix.when) && fix.when <= Date.now()) rejectedAt = Math.max(rejectedAt, fix.when);
            if (prior) rejectedAt = Math.max(rejectedAt, prior.when);
            prior = sighting = undefined;
          }
        } else if (next.status !== "loading") {
          prior = sighting = undefined;
        }
        render();
      });
      return;
    }
    const fresh = sighting && sighting.vehicle.when <= now && now < sighting.vehicle.when + maxAge ? sighting : null;
    update({status: report.status, ...(report.status === "ok" && fresh)});
    const until = fresh ? Math.min(visit.closes, fresh.vehicle.when + maxAge) : visit.closes;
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
