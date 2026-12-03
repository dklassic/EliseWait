import {buildPushPayload} from "@block65/webcrypto-web-push";
import {nearbyVisits} from "../crates/trash-web/static/home-nearby.js";
import {bucket} from "./bucket.mjs";

const week = 7 * 86400;
export const now = () => Math.floor(Date.now() / 1000);
export const validToken = token => typeof token === "string" && /^[0-9a-f]{32}$/i.test(token);

function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    const allowed = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname)
      || url.hostname.endsWith(".push.apple.com") || url.hostname.endsWith(".notify.windows.com");
    return allowed && url.href === sub.endpoint && url.protocol === "https:" && !url.port && !url.hash &&
      !url.username && !url.password && /^[\w-]{22}$/.test(sub.keys.auth) && /^[\w-]{87}$/.test(sub.keys.p256dh) &&
      atob(sub.keys.p256dh.replaceAll("-", "+").replaceAll("_", "/")).charCodeAt(0) === 4;
  } catch { return false; }
}

export function validate(r, time) {
  if (!r || !validToken(r.token) || !validSubscription(r.subscription) || typeof r.english !== "boolean" ||
      typeof r.spot !== "string" || !r.spot.trim() || new TextEncoder().encode(r.spot).length > 800 ||
      !Number.isInteger(r.minutes) || r.minutes < 0 || r.minutes >= week / 60 ||
      !Number.isSafeInteger(r.pickup) || r.pickup <= time || r.pickup > time + week) return 400;
  if (r.weekly != null && (!["stop", "facility"].includes(r.weekly.kind) ||
      typeof r.weekly.area !== "string" || !/^[a-z0-9-]{1,80}$/.test(r.weekly.area) ||
      typeof r.weekly.stop !== "string" || !r.weekly.stop || r.weekly.stop.length > 256)) return 400;
  return r.pickup - r.minutes * 60 <= time ? 409 : 200;
}

export async function scheduledSpot(assets, rule, pickup) {
  const prefix = "https://assets.local/reminder-data/" + rule.area + "/";
  const load = async name => {
    const response = await assets.fetch(prefix + name);
    if (response.status === 404) return null;
    if (!response.ok) throw Error("Timetable unavailable");
    return response.json();
  };
  const [guide, rows] = await Promise.all([load("calendar.json"), load(rule.kind + "-" + bucket(rule.stop) + ".json")]);
  const row = rows?.find(r => r.id === rule.stop);
  if (!guide || !row || pickup % 60 !== 0) return null;
  const wall = new Date((pickup + 8 * 3600) * 1000).toISOString();
  const feed = {area: {id: rule.area}, kind: rule.kind, snapshot: {records: [row]}};
  const {visits} = nearbyVisits(guide, [feed], wall.slice(0, 10), row, 0);
  return visits.some(v => v.time === wall.slice(11, 16)) ? row.addr || row.operator || row.route || row.id : null;
}

export async function sendPush(r, vapid) {
  const message = {spot: r.spot, pickup: r.pickup, english: r.english, tag: r.token + "-" + r.pickup};
  const payload = await buildPushPayload({data: message, options: {ttl: Math.max(1, Math.min(86400, r.pickup + 60 - now()))}}, r.subscription, vapid);
  return fetch(r.subscription.endpoint, {...payload, redirect: "manual", signal: AbortSignal.timeout(8000)});
}

export function nextOccurrence(r, time) {
  const due = r.pickup - r.minutes * 60;
  return r.pickup + (1 + Math.floor(Math.max(0, time - due) / week)) * week;
}
