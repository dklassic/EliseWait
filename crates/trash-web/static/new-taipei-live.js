// The Worker publishes the current fleet for one line. A route assignment and a fresh
// observation can locate a truck; the feed carries no stop arrival or prediction.
import { createPoller } from "./gps.js";
import { distance } from "./stop-schedules.js";
import { consecutiveFixes } from "./run-observations.js";

const minute = 60000;
const localDay = ms => new Date(ms + 8 * 60 * minute).toISOString().slice(0, 10);
const urlFor = id => "/api/trucks/new-taipei/" + id;

export function reportedOnNewTaipeiLine(fix, line, date) {
  return fix.route === line && Number.isFinite(fix.when) && localDay(fix.when) === date;
}

function authorized(feed, page) {
  if (!feed || !/^\d{6}$/.test(feed.routeId) || !feed.routes?.includes(feed.routeId) ||
    feed.url !== urlFor(feed.routeId) || !Number.isSafeInteger(feed.min_interval_seconds) ||
    feed.min_interval_seconds < 300) return false;
  const loopback = ["http:", "https:"].includes(page.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(page.hostname);
  if (feed.status === "test_origin_only") return loopback;
  if (feed.status !== "verified") return false;
  return (loopback && feed.allow_loopback === true) ||
    (page.protocol === "https:" && feed.verified_origin === page.origin);
}

export function canReadNewTaipeiRoute(config, routeId, page = location) {
  return authorized({...config, url: urlFor(routeId), routeId}, page);
}

const timestamp = text => typeof text === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? Date.parse(text) : NaN;

function decode(body, routeId) {
  if (body?.source !== "new-taipei-truck-positions" || body.route_id !== routeId ||
    !Number.isFinite(timestamp(body.retrieved_at)) || !Array.isArray(body.vehicles)) throw Error("Unrecognized route report");
  return body;
}

export function newTaipeiObservation(report, date, stops, now) {
  const retrieved = timestamp(report?.retrieved_at);
  if (report?.state === "ambiguous" || !Number.isFinite(retrieved) || retrieved > now + minute || now - retrieved >= 5 * minute ||
    localDay(retrieved) !== date || localDay(now) !== date || !Array.isArray(report.vehicles) || report.vehicles.length !== 1) return null;
  const row = report.vehicles[0];
  const when = timestamp(row?.observed_at);
  if (typeof row?.plate !== "string" || !row.plate.trim() || !Number.isFinite(when) ||
    !Number.isFinite(row.lat) || !Number.isFinite(row.lon) || localDay(when) !== date ||
    when > Math.min(retrieved, now) + minute || now - when > 10 * minute) return null;
  const start = Date.parse(date + "T00:00:00+08:00");
  const nearRun = stops.some(stop => {
    const [hour, min] = stop.time.split(":").map(Number);
    return Math.abs(when - start - (hour * 60 + min) * minute) <= 15 * minute &&
      distance(row.lat, row.lon, stop.lat, stop.lon) <= 100;
  });
  return nearRun ? {id: row.plate, lat: row.lat, lon: row.lon, when} : null;
}

// Ordered stops passed here already serve the requested material and service date.
export function newTaipeiAnchor(fix, date, stops, now) {
  if (!Number.isFinite(fix?.when) || fix.when > now + minute || now - fix.when > 5 * minute || localDay(fix.when) !== date) return null;
  const midnight = Date.parse(date + "T00:00:00+08:00");
  const candidates = [];
  for (const stop of stops) {
    const [h, m] = stop.time.split(":").map(Number);
    const difference = fix.when - midnight - (h * 60 + m) * minute;
    if (Math.abs(difference) > 10 * minute) continue;
    const meters = distance(fix.lat, fix.lon, stop.lat, stop.lon);
    if (meters <= 50) candidates.push({stop, meters});
  }
  candidates.sort((a,b) => a.meters - b.meters);
  const [first, second] = candidates;
  if (!first || first.meters > 35 || (second && second.meters - first.meters < 15)) return null;
  return {fix, stop: first.stop, meters: first.meters};
}

export function newTaipeiOrderedRun(stops) {
  const first = stops[0];
  return stops.length > 1 && stops.every((s, i) => s.route_id === first.route_id && s.district === first.district &&
    s.route === first.route && s.run === first.run && Number.isInteger(s.sequence) && s.sequence > 0 &&
    (!i || (stops[i - 1].sequence < s.sequence && stops[i - 1].time <= s.time)));
}

export function sameReviewedNewTaipeiRun(day, allStops, activeStops) {
  if (!Number.isInteger(day) || day < 1 || day > 7 || !activeStops.length) return false;
  const reviewed = allStops.filter(row => row.days?.garbage?.includes(day));
  return reviewed.length === activeStops.length && reviewed.every((row, i) => row.id === activeStops[i].id);
}

export function newTaipeiProgress(prior, current, target, stops) {
  if (!prior || !current || prior.stop.route_id !== current.stop.route_id ||
      current.stop.route_id !== target.route_id || !newTaipeiOrderedRun(stops) || prior.fix.id !== current.fix.id ||
      !consecutiveFixes(prior.fix, current.fix, 300) ||
      distance(prior.fix.lat, prior.fix.lon, current.fix.lat, current.fix.lon) < 30 ||
      distance(prior.stop.lat, prior.stop.lon, current.stop.lat, current.stop.lon) < 30) return null;
  const before = stops.findIndex(r => r.id === prior.stop.id);
  const latest = stops.findIndex(r => r.id === current.stop.id);
  const selected = stops.findIndex(r => r.id === target.id);
  if (before < 0 || latest <= before || selected < 0 || prior.stop.sequence >= current.stop.sequence ||
      prior.stop.time > current.stop.time) return null;
  return {stopId: current.stop.id, sequence: current.stop.sequence, remaining: Math.max(0, selected - latest), passed: latest > selected};
}

export function previousNewTaipeiAnchor(report, date, stops) {
  const earlier = report.previous_report;
  if (earlier?.source !== "new-taipei-truck-positions" || earlier.route_id !== report.route_id ||
      earlier.state !== "reporting") return null;
  const at = timestamp(earlier.retrieved_at), gap = timestamp(report.retrieved_at) - at;
  if (!(gap > 0 && gap <= 615000)) return null;
  const fix = newTaipeiObservation(earlier, date, stops, at);
  return newTaipeiAnchor(fix, date, stops, at);
}

let poller;
export function watchNewTaipeiVisit({config, date, stop, routeStops, allStops, stream}, update, browser = window) {
  const feed = {...config, url: urlFor(stop.route_id), routeId: stop.route_id, adapter: stop.route_id};
  if (stream !== "general" || !authorized(feed, browser.location) ||
    !sameReviewedNewTaipeiRun(config.reviewed_weekday, allStops, routeStops) ||
    !routeStops.every(r => r.route_id === stop.route_id && r.run === stop.run)) {
    update({status: "unavailable"});
    return () => {};
  }
  poller ??= createPoller(browser, {authorize: authorized, decode});
  const mid = Date.parse(date + "T00:00:00+08:00");
  const at = time => mid + Number(time.slice(0, 2)) * 60 * minute + Number(time.slice(3)) * minute;
  const opens = Math.min(...routeStops.map(r => at(r.time))) - 15 * minute;
  const closes = Math.max(...routeStops.map(r => at(r.end_time || r.time))) + 15 * minute;
  let timer, subscribed = false, current = {}, lastRead, latest, previousFix, progress, invalidRead;
  function render() {
    const now = browser.Date.now();
    const activePeriod = localDay(now) === date && now >= opens && now <= closes;
    if (!activePeriod) {
      if (subscribed) poller.pause();
      subscribed = false;
      current = {};
      lastRead = latest = previousFix = progress = invalidRead = null;
      update({status: "scheduled"});
    } else if (!subscribed) {
      subscribed = true;
      poller.attach(feed, next => { current = next; render(); });
    } else {
      const usable = ["ok", "loading"].includes(current.status) && current.rows?.source;
      const vehicle = usable ? newTaipeiObservation(current.rows, date, routeStops, now) : null;
      const anchor = newTaipeiAnchor(vehicle, date, routeStops, now);
      if (!usable) {
        lastRead = latest = previousFix = progress = invalidRead = null;
      } else if (current.rows.retrieved_at !== lastRead) {
        lastRead = current.rows.retrieved_at;
        const sameVehicle = latest && anchor && latest.fix.id === anchor.fix.id;
        const sameTime = sameVehicle && anchor.fix.when === latest.fix.when;
        invalidRead = sameVehicle && (anchor.fix.when < latest.fix.when ||
          (sameTime && (anchor.fix.lat !== latest.fix.lat || anchor.fix.lon !== latest.fix.lon)));
        if (invalidRead) {
          progress = latest = previousFix = null;
        } else if (!sameTime) {
          const earlier = latest || (anchor && previousNewTaipeiAnchor(current.rows, date, routeStops));
          progress = newTaipeiProgress(earlier, anchor, stop, routeStops);
          previousFix = progress ? earlier.fix : null;
          latest = anchor;
        }
      }
      const ambiguous = invalidRead || (usable && (current.rows.state === "ambiguous" || current.rows.vehicles.length > 1));
      update({status: ambiguous ? "ambiguous" : current.status,
        previousVehicle: anchor && !ambiguous ? previousFix : null,
        vehicle: ambiguous ? null : vehicle, progress: anchor && !ambiguous ? progress : null});
    }
    browser.clearTimeout(timer);
    if (!browser.document.hidden && now < closes) {
      const nextChange = activePeriod ? Math.min(closes + 1, now + 15000) : opens;
      if (nextChange > now) timer = browser.setTimeout(render, nextChange - now);
    }
  }
  browser.document.addEventListener("visibilitychange", render);
  render();
  return () => {
    browser.document.removeEventListener("visibilitychange", render);
    browser.clearTimeout(timer);
    if (subscribed) poller.pause();
  };
}
