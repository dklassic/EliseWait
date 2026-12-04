// The timetable supplies a plate per address window. Its stop-group ID and the
// GPS feed's lineid refer to different things. Match the vehicle and observed
// place/time directly. The result describes a sighting, with no inferred path.
import {at, minute} from "./arrival-estimator.js";
import {weekday} from "./common.js";
import {attach, pause, permitted} from "./gps.js";
import {distance} from "./stop-schedules.js";

const taiwanDay = time => new Date(time + 480 * minute).toISOString().slice(0, 10);
const addressCatalog = "https://data.gov.tw/dataset/177460";
const clock = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const located = stop => stop.point_basis === "house_number" && stop.point_source_url === addressCatalog &&
  Number.isFinite(stop.lat) && Number.isFinite(stop.lon);
const maxDistance = 100;
const maxAge = 8 * minute;
const grace = 2 * minute;

export function taichungVisit(selected, records, date, stream) {
  if (stream !== "general" || !selected.id?.startsWith("taichung-") || !located(selected) ||
      !selected.scheduled_plate || !selected.village || !selected.district ||
      !clock(selected.time) || !clock(selected.end_time) || selected.end_time < selected.time ||
      !selected.days?.garbage?.includes(weekday(date))) return null;
  const day = weekday(date);
  const alternatives = records.filter(row => row.district === selected.district &&
    (!row.village || row.village === selected.village) && row.days?.garbage?.includes(day) &&
    (row.scheduled_plate === selected.scheduled_plate || row.addr === selected.addr));
  return {selected, alternatives, date, opens: at(date, selected.time) - grace,
    closes: at(date, selected.end_time) + grace};
}

export function taichungObservation(visit, fix, now) {
  if (!visit || !fix || !Number.isFinite(fix.when) || !Number.isFinite(now)) return null;
  const {selected, alternatives, date, opens, closes} = visit;
  if (now < opens || now >= closes || fix.when < opens || fix.when >= closes ||
      fix.when > now || now - fix.when >= maxAge || taiwanDay(now) !== date || taiwanDay(fix.when) !== date ||
      fix.id !== selected.scheduled_plate || typeof fix.address !== "string" ||
      fix.address.replace(/\s/g, "").replace(/^台中市/, "臺中市") !== "臺中市" + selected.district + selected.village)
    return null;
  const meters = distance(fix.lat, fix.lon, selected.lat, selected.lon);
  if (meters > maxDistance) return null;
  const possible = alternatives.filter(row => {
    if (!clock(row.time)) return true;
    const start = at(date, row.time);
    // Unmapped alternatives cannot be ruled out by distance; allow an extra
    // reporting interval for a competing visit that has no published end time.
    const end = clock(row.end_time) ? at(date, row.end_time) : start + 10 * minute;
    return fix.when >= start - grace && fix.when < end + grace &&
      (!located(row) || distance(fix.lat, fix.lon, row.lat, row.lon) <= maxDistance);
  });
  if (possible.length !== 1 || possible[0].id !== selected.id) return null;
  return {vehicle: fix, addressDistance: Math.round(meters / 10) * 10};
}

export function watchTaichungVisit(visit, gps, update) {
  if (!visit || gps?.adapter !== "taichung_positions" || !permitted(gps)) {
    update({status: "unavailable"});
    return () => {};
  }
  let timer, subscribed = false, report = {};
  function render() {
    clearTimeout(timer);
    const now = Date.now();
    if (now < visit.opens || now >= visit.closes || taiwanDay(now) !== visit.date) {
      if (subscribed) pause();
      subscribed = false;
      report = {};
      update({status: "scheduled"});
    } else if (!subscribed) {
      subscribed = true;
      attach(gps, next => { report = next; render(); });
      return;
    } else {
      const fix = report.status === "ok" && report.rows.find(row => row.id === visit.selected.scheduled_plate);
      const sighting = taichungObservation(visit, fix, now);
      update({status: report.status, ...sighting});
      if (sighting && !document.hidden) {
        timer = setTimeout(render, Math.min(fix.when + maxAge, visit.closes) - now);
        return;
      }
    }
    if (!document.hidden && now < visit.closes)
      timer = setTimeout(render, (now < visit.opens ? visit.opens : visit.closes) - now);
  }
  document.addEventListener("visibilitychange", render);
  render();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", render);
    if (subscribed) pause();
  };
}
