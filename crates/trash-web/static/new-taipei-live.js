// The Worker publishes the current fleet for one line. A route assignment and a fresh
// observation can locate a truck; the feed carries no stop arrival or prediction.
import { createPoller } from "./gps.js";
import { distance } from "./stop-schedules.js";

const minute = 60000;
const localDay = ms => new Date(ms + 8 * 60 * minute).toISOString().slice(0, 10);
const urlFor = id => "/api/trucks/new-taipei/" + id;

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
  if (!Number.isFinite(retrieved) || retrieved > now + minute || now - retrieved >= 5 * minute ||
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

let poller;
export function watchNewTaipeiVisit({config, date, stop, routeStops, stream}, update, browser = window) {
  const feed = {...config, url: urlFor(stop.route_id), routeId: stop.route_id, adapter: stop.route_id};
  if (stream !== "general" || !authorized(feed, browser.location) || !routeStops.length ||
    !routeStops.every(r => r.route_id === stop.route_id && r.run === stop.run)) {
    update({status: "unavailable"});
    return () => {};
  }
  poller ??= createPoller(browser, {authorize: authorized, decode});
  const mid = Date.parse(date + "T00:00:00+08:00");
  const at = time => mid + Number(time.slice(0, 2)) * 60 * minute + Number(time.slice(3)) * minute;
  const opens = Math.min(...routeStops.map(r => at(r.time))) - 15 * minute;
  const closes = Math.max(...routeStops.map(r => at(r.end_time || r.time))) + 15 * minute;
  let timer, subscribed = false, current = {};
  function render() {
    const now = browser.Date.now();
    const activePeriod = localDay(now) === date && now >= opens && now <= closes;
    if (!activePeriod) {
      if (subscribed) poller.pause();
      subscribed = false;
      current = {};
      update({status: "scheduled"});
    } else if (!subscribed) {
      subscribed = true;
      poller.attach(feed, next => { current = next; render(); });
    } else {
      const usable = ["ok", "loading"].includes(current.status) && current.rows?.source;
      const vehicle = usable ? newTaipeiObservation(current.rows, date, routeStops, now) : null;
      update({status: usable && current.rows.vehicles.length > 1 ? "ambiguous" : current.status, vehicle});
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
