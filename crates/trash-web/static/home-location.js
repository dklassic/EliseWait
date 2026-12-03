import { loadPlaceSnapshot } from "./stop-schedules.js";
import { searchTaiwanPlaces } from "./location-search.js";

const storageKey = "tw-guide-home-point";
let sessionPoint;
let memoryOnly = false;

export function savedHomePoint(areaId) {
  let point = sessionPoint;
  if (!memoryOnly) {
    try {
      point = JSON.parse(localStorage.getItem(storageKey));
    } catch {
      // Storage can become unavailable after the point was saved.
    }
  }
  return point && point.area === areaId && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point.lon) && Math.abs(point.lon) <= 180 ? point : null;
}

export function storeHomePoint(point) {
  sessionPoint = point;
  try {
    if (point) localStorage.setItem(storageKey, JSON.stringify(point));
    else localStorage.removeItem(storageKey);
    memoryOnly = false;
  } catch {
    memoryOnly = true;
  }
}

async function findMappedAddresses(area, district, query) {
  const sources = [area?.schedule_source, area?.facilities_source].filter(Boolean);
  if (!sources.length) return [];
  const normalize = value => value.normalize("NFKC").toLowerCase().replaceAll("臺", "台")
    .replace(/([一二三四五六七八九十])段/g, (_, digit) => "一二三四五六七八九十".indexOf(digit) + 1 + "段")
    .replace(/\s+/g, "");
  const text = normalize(query);
  const city = normalize(area.name_zh);
  const wanted = text.startsWith(city) ? text.slice(city.length) : text;
  if (!wanted) return [];
  const snapshots = await Promise.allSettled(sources.map(loadPlaceSnapshot));
  const matches = new Map();
  for (const source of snapshots) {
    if (source.status !== "fulfilled") continue;
    for (const row of source.value.records) {
      if (!row.addr || !Number.isFinite(row.lat) || !Number.isFinite(row.lon)) continue;
      const street = row.district && !row.addr.includes(row.district) ? row.district + " " + row.addr : row.addr;
      const address = normalize(street);
      const name = normalize(row.addr);
      const stopName = [row.operator, row.route].find(value => value && normalize(value).includes(wanted));
      if (!address.includes(wanted) && !name.includes(wanted) && !stopName) continue;
      const label = stopName ? stopName + " · " + street : street;
      const exact = name === wanted || address === wanted || (stopName && normalize(stopName) === wanted);
      const score = (exact ? 0 : 2) + (row.district === district ? 0 : 1);
      const key = label + "|" + row.lat.toFixed(5) + "|" + row.lon.toFixed(5);
      if (!matches.has(key)) matches.set(key, {label, lat: row.lat, lon: row.lon, score});
    }
  }
  return [...matches.values()].sort((a, b) => a.score - b.score || a.label.localeCompare(b.label, "zh-TW")).slice(0, 8);
}

export async function findHomeLocations(area, district, query, bounds, signal) {
  const [online, stops] = await Promise.allSettled([
    searchTaiwanPlaces(query, bounds, signal),
    findMappedAddresses(area, district, query),
  ]);
  const matches = online.status === "fulfilled" ? online.value : [];
  for (const stop of stops.status === "fulfilled" ? stops.value : []) {
    if (!matches.some(place => place.label === stop.label && place.lat === stop.lat && place.lon === stop.lon))
      matches.push({...stop, collectionStop: true});
  }
  if (!matches.length && online.status === "rejected") throw online.reason;
  return {matches, onlineUnavailable: online.status === "rejected"};
}
