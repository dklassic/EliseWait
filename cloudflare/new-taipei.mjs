// New Taipei publishes its full CSV for application integrations under OGDL 1.0.
// The connector accepts route IDs only. It never forwards client input upstream.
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
      newest.set(plate, {route, plate, lat, lon, observed_at, when});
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

async function readText(response) {
  if (!response.body || Number(response.headers.get("content-length")) > MAX_BYTES) throw Error("Invalid fleet size");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let size = 0, text = "";
  for (;;) {
    const {value, done} = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw Error("Fleet exceeds byte limit");
    }
    text += decoder.decode(value, {stream:true});
  }
}

function retryAt(header, now) {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Math.min(Number.MAX_SAFE_INTEGER, now + 1000 * Number(header));
  return Date.parse(header) || 0;
}

// Called under the single fleet Durable Object's concurrency lock. Persist only
// the earliest allowed upstream request; positions live in memory until expiry.
// A cold start during the cooldown returns unavailable without repeating the read.
export async function readNtpcRoute(state, storage, route, fetcher, clock) {
  const now = clock();
  const gate = state.gate || await storage.get("gate") || {until:0, status:503};
  if (gate.until <= now) {
    state.snapshot = null;
    state.gate = {until: now + INTERVAL, status:503};
    await storage.put("gate", state.gate);
    try {
      const response = await fetcher(NTPC_FEED, {method:"GET", redirect:"manual", cache:"no-store", credentials:"omit",
        signal:AbortSignal.timeout(10_000)});
      if (response.status !== 200) {
        state.gate.status = response.status === 429 ? 429 : 503;
        state.gate.until = Math.max(state.gate.until, retryAt(response.headers.get("retry-after"), clock()));
        await response.body?.cancel();
        await storage.put("gate", state.gate);
      } else if (response.headers.get("content-type")?.toLowerCase().includes("text/csv")) {
        const text = await readText(response);
        const retrieved = clock();
        const {routes, conflicts} = inspectNtpcFleet(text, retrieved);
        state.snapshot = {retrieved, routes, conflicts};
      } else {
        await response.body?.cancel();
      }
    } catch (error) {
      console.warn("New Taipei feed unavailable:", error.message);
      // A rejected request, timeout, or unrecognized file uses the same cooldown.
    }
  } else {
    state.gate = gate;
  }
  if (!state.snapshot) return {status:state.gate.status, retry:Math.max(1, Math.ceil((state.gate.until - clock())/1000))};
  const ambiguous = state.snapshot.conflicts.has(route);
  const reports = ambiguous ? [] : state.snapshot.routes.get(route) || [];
  const vehicles = reports.filter(row => clock() - row.when <= MAX_AGE)
    .map(({plate,lat,lon,observed_at}) => ({plate,lat,lon,observed_at}));
  return {status:200, body:{source:SOURCE,
    retrieved_at:new Date(state.snapshot.retrieved).toISOString(),route_id:route,
    state:ambiguous ? "ambiguous" : vehicles.length ? "reporting" : reports.length ? "stale" : "unreported",vehicles}};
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
  if (!/^\d{6}$/.test(route) || url.search) return answer({error:"Expected a six-digit route ID"},400);

  // Read from this deployment's bundled registry before touching the fleet or
  // its cache. Only a reviewed pilot route can be checked before frontend promotion.
  let policy;
  try {
    const asset = await env.ASSETS.fetch(new URL(RELAY_ASSET, url).href);
    if (asset.ok && asset.headers.get("content-type")?.includes("application/json")) policy = await asset.json();
  } catch {
    // A missing or unreadable release policy disables the relay.
  }
  if (policy?.source !== SOURCE || policy.url !== NTPC_FEED || !Array.isArray(policy.routes) ||
      !(policy.status === "test_origin_only" ||
        (policy.status === "verified" && policy.verified_origin === url.origin)))
    return answer({error:"Route relay unavailable"},503);
  if (!policy.routes.includes(route)) return answer({error:"Route outside this pilot"},404);
  const result = await env.NEW_TAIPEI_FLEET.getByName("municipal-fleet").route(route);
  if (result.status === 200) return answer(result.body,200);
  return answer({error:"Municipal report unavailable"},result.status,{"Retry-After":String(result.retry)});
}
