import {fleetSnapshot} from "./fleet-cache.mjs";

// New Taipei publishes its full CSV for application integrations under OGDL 1.0.
// The fleet and route views share one fixed municipal download.
export const NTPC_FEED = "https://data.ntpc.gov.tw/api/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6/csv/file";
export const NTPC_BASE = "/api/trucks/new-taipei/";
const SOURCE = "new-taipei-truck-positions";
const RELAY_ASSET = "/data/new-taipei-relay.json";
const INTERVAL = 300_000;
const MAX_BYTES = 512 * 1024;
const MAX_ROWS = 3000;
const MAX_AGE = 600_000;

function csvRows(text) {
  // Match one CSV field and its delimiter at a time. The sticky flag prevents a
  // truncated quoted field from being accepted as a shorter, unquoted field.
  const field = /(?:"((?:[^"]|"")*)"|([^,"\r\n]*))([,\n]|\r\n|\r|$)/y;
  const rows = [];
  let cells = [], at = 0;
  while (at < text.length) {
    field.lastIndex = at;
    const match = field.exec(text);
    if (!match || match[0].length === 0) throw Error("Invalid CSV field");
    cells.push(match[1] === undefined ? match[2] : match[1].replaceAll('""','"'));
    if (cells.length > 36) throw Error("Too many CSV columns");
    at = field.lastIndex;
    if (match[3] !== "," || at === text.length) {
      if (match[3] === ",") cells.push("");
      if (cells.some(v => v.trim() !== "")) rows.push(cells);
      if (rows.length > MAX_ROWS + 1) throw Error("Fleet exceeds row limit");
      cells = [];
    }
  }
  return rows;
}

function municipalTime(value) {
  const match = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value);
  if (!match) return null;
  const wall = match[1] + "-" + match[2] + "-" + match[3] + "T" + match[4];
  const date = new Date(wall + "Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0,19) !== wall) return null;
  return wall + "+08:00";
}

function coordinate(raw) {
  return /^[+-]?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
}

export function inspectNtpcFleet(text, now) {
  const [header, ...rows] = csvRows(text.replace(/^\uFEFF/, ""));
  const index = new Map(header?.map((key,i) => [key.trim(),i]));
  if (!header || index.size !== header.length || !["lineid","car","time","longitude","latitude"].every(k => index.has(k)))
    throw Error("Invalid New Taipei GPS header");
  const newest = new Map(), assignments = new Map(), seen = new Map(), conflicts = new Set();
  let exactDuplicates = 0;
  for (const row of rows) {
    if (row.length !== header.length) continue;
    const val = key => row[index.get(key)].trim();
    const route = val("lineid"), plate = val("car"), observed_at = municipalTime(val("time"));
    const address = index.has("location") ? val("location").slice(0, 240) : "";
    const lat = coordinate(val("latitude")), lon = coordinate(val("longitude"));
    if (!/^\d{6}$/.test(route) || !plate || plate.length > 30 || !observed_at ||
        !(lat >= 21 && lat <= 27 && lon >= 117 && lon <= 123)) continue;
    const when = Date.parse(observed_at);
    if (when > now + 60_000) continue;
    if (now - when <= MAX_AGE) {
      const lines = assignments.get(plate) || new Set();
      lines.add(route);
      assignments.set(plate, lines);
      const key = JSON.stringify([plate, when]);
      const earlier = seen.get(key);
      if (earlier && (earlier.route !== route || earlier.lat !== lat || earlier.lon !== lon)) {
        conflicts.add(earlier.route);
        conflicts.add(route);
      } else if (earlier) {
        exactDuplicates++;
      }
      seen.set(key, {route, lat, lon});
    }
    const previous = newest.get(plate);
    if (!previous || when > previous.when) {
      newest.set(plate, {route, plate, lat, lon, observed_at, when, address});
    } else if (when === previous.when && (previous.route !== route || previous.lat !== lat || previous.lon !== lon)) {
      previous.ambiguous = true;
    }
  }
  if (rows.length && !newest.size) throw Error("No valid municipal GPS records");
  const routes = new Map();
  for (const row of newest.values()) {
    if (row.ambiguous) continue;
    const vehicles = routes.get(row.route) || [];
    vehicles.push(row);
    routes.set(row.route, vehicles);
  }
  for (const lines of assignments.values()) {
    if (lines.size > 1) for (const route of lines) conflicts.add(route);
  }
  return {routes, conflicts, assignments, exactDuplicates};
}

export function ntpcFleet(text, now) {
  return inspectNtpcFleet(text, now).routes;
}

const config = {url:NTPC_FEED, interval:INTERVAL, mime:"text/csv", maxBytes:MAX_BYTES, decode:inspectNtpcFleet};

function routeReport(snapshot, route, now) {
  const ambiguous = snapshot.conflicts.has(route);
  const reports = ambiguous ? [] : snapshot.routes.get(route) || [];
  const vehicles = reports.filter(row => now - row.when <= MAX_AGE)
    .map(({plate, lat, lon, observed_at}) => ({plate, lat, lon, observed_at}));
  return {source: SOURCE, route_id: route, retrieved_at: new Date(snapshot.retrieved).toISOString(),
    state: ambiguous ? "ambiguous" : vehicles.length ? "reporting" : reports.length ? "stale" : "unreported", vehicles};
}

export async function readNtpcRoute(state, storage, route, fetcher, clock, allowed = [route]) {
  const result = await fleetSnapshot(state, storage, config, fetcher, clock);
  if (!result.snapshot) {
    delete state.reports;
    return result;
  }
  const snapshot = result.snapshot;
  if (state.reports?.retrieved !== snapshot.retrieved) {
    // Retain one preceding observation only for unambiguous, reviewed lines.
    // A cold object or a failed city read starts over with the current snapshot.
    const prior = state.reports;
    const recent = new Map();
    for (const id of allowed) {
      const report = routeReport(snapshot, id, snapshot.retrieved);
      if (report.vehicles.length === 1 && snapshot.retrieved - Date.parse(report.vehicles[0].observed_at) <= INTERVAL)
        recent.set(id, report);
    }
    const gap = snapshot.retrieved - prior?.retrieved;
    state.reports = {retrieved: snapshot.retrieved, recent,
      previous: gap > 0 && gap <= 2 * INTERVAL + 15000 ? prior.recent : null};
  }
  if (route === null) {
    const now = clock();
    const vehicles = [];
    for (const [line, records] of snapshot.routes) {
      if (snapshot.conflicts.has(line)) continue;
      for (const {plate, lat, lon, when, address} of records) {
        if (now - when <= MAX_AGE) vehicles.push({id:plate, route:line, lat, lon, when, address});
      }
    }
    return {status:200, body:{source:SOURCE, retrieved_at:new Date(snapshot.retrieved).toISOString(), vehicles}};
  }
  const body = routeReport(snapshot, route, clock());
  const earlier = state.reports.previous?.get(route);
  if (earlier && body.vehicles.length === 1) {
    const first = earlier.vehicles[0], last = body.vehicles[0];
    if (first.plate === last.plate && first.observed_at.slice(0, 10) === last.observed_at.slice(0, 10) &&
        Date.parse(first.observed_at) < Date.parse(last.observed_at)) body.previous_report = earlier;
  }
  return {status: 200, body};
}

export async function ntpcResponse(request, env) {
  const url = new URL(request.url);
  const headers = {"Cache-Control":"no-store", "Cross-Origin-Resource-Policy":"same-origin"};
  const answer = (body,status,extra={}) => Response.json(body,{status,headers:{...headers,...extra}});
  if (url.origin !== env.NEW_TAIPEI_APP_ORIGIN ||
      (request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) ||
      request.headers.get("Sec-Fetch-Site") === "cross-site") return answer({error:"Unapproved origin"},403);
  if (request.method !== "GET") return answer({error:"GET required"},405,{Allow:"GET"});
  const route = url.pathname.slice(NTPC_BASE.length);
  const fleet = route === "fleet";
  if ((!fleet && !/^\d{6}$/.test(route)) || url.search) return answer({error:"Expected a six-digit route ID"},400);

  // Read from this deployment's bundled registry before touching the fleet or
  // its cache. Only a reviewed pilot route can be checked before frontend promotion.
  let policy;
  try {
    const asset = await env.ASSETS.fetch(new URL(RELAY_ASSET, url).href);
    if (asset.ok && asset.headers.get("content-type")?.includes("application/json")) policy = await asset.json();
  } catch {
    // A missing or unreadable release policy disables the relay.
  }
  if (policy?.source !== SOURCE || policy.url !== NTPC_FEED || !Array.isArray(policy.routes))
    return answer({error:"Municipal relay unavailable"},503);
  const access = fleet ? policy.fleet_map : policy;
  if (!(access?.status === "test_origin_only" || (access?.status === "verified" && access.verified_origin === url.origin)))
    return answer({error:"Municipal relay unavailable"},503);
  if (!fleet && !policy.routes.includes(route)) return answer({error:"Route outside this pilot"},404);
  const result = await env.NEW_TAIPEI_FLEET.getByName("municipal-fleet").route(fleet ? null : route, policy.routes);
  if (result.status === 200) return answer(result.body,200);
  return answer({error:"Municipal report unavailable"},result.status,{"Retry-After":String(result.retry)});
}
