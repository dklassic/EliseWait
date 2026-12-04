import {fleetSnapshot} from "./fleet-cache.mjs";
import {observations} from "../crates/trash-web/static/gps.js";

export const CHIAYI_PATH = "/api/trucks/chiayi-city";
export const CHIAYI_FEED = "https://cleaner.web.cycepb.gov.tw/Car.ashx?SAVE=Y";
const SOURCE = "chiayi-city-truck-positions";
const interval = 300_000;

function decode(content, now) {
  const rows = JSON.parse(content);
  if (!Array.isArray(rows) || rows.length > 1000) throw Error("Invalid city fleet");
  const vehicles = observations(rows, "chiayi_city_positions")
    .filter(row => row.when <= now + 60_000 && row.when >= now - 2 * interval);
  return {vehicles};
}

const config = {url:CHIAYI_FEED, interval, mime:"application/json", maxBytes:256*1024, decode};

export async function readChiayiFleet(state, storage, fetcher, clock) {
  const result = await fleetSnapshot(state, storage, config, fetcher, clock);
  if (!result.snapshot) return result;
  const now = clock();
  const vehicles = result.snapshot.vehicles.filter(row => row.when >= now - 2 * interval);
  return {status:200, body:{source:SOURCE, retrieved_at:new Date(result.snapshot.retrieved).toISOString(), vehicles}};
}

export async function chiayiResponse(request, env) {
  const url = new URL(request.url);
  const headers = {"Cache-Control":"no-store","Cross-Origin-Resource-Policy":"same-origin"};
  const answer = (body,status,extra={}) => Response.json(body,{status,headers:{...headers,...extra}});
  if (url.origin !== env.CHIAYI_APP_ORIGIN ||
      (request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) ||
      request.headers.get("Sec-Fetch-Site") === "cross-site") return answer({error:"Unapproved origin"},403);
  if (request.method !== "GET") return answer({error:"GET required"},405,{Allow:"GET"});
  if (url.search || url.pathname !== CHIAYI_PATH) return answer({error:"Unexpected fleet request"},400);
  // Serve the endpoint only for releases that carry the approved municipal source.
  let policy;
  try {
    const response = await env.ASSETS.fetch(new URL("/data/chiayi-city-relay.json",url).href);
    if (response.ok && response.headers.get("content-type")?.includes("application/json")) policy = await response.json();
  } catch {}
  if (policy?.source !== SOURCE || policy.url !== CHIAYI_FEED ||
      !(policy.status === "test_origin_only" || (policy.status === "verified" && policy.verified_origin === url.origin)))
    return answer({error:"Municipal feed unavailable"},503);
  const result = await env.CHIAYI_FLEET.getByName("municipal-fleet").read();
  if (result.status === 200) return answer(result.body,200);
  return answer({error:"Municipal report unavailable"},result.status,{"Retry-After":String(result.retry)});
}
