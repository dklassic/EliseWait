import { esc, exception, json, readLocal, route, saveLocal, t, weekday } from "./common.js";
import { dayPlan, districtCalendar } from "./collection-days.js";

const loaded = new Map();

export function pickupCountdown(delay) {
  if (delay <= 0) return t("目前為班表時段", "Within the scheduled window");
  const hours = Math.floor(delay / 60), remainder = delay % 60;
  return hours ? t(`還有 ${hours} 小時 ${remainder} 分鐘`, `in ${hours} h ${remainder} min`)
    : t(`還有 ${delay} 分鐘`, `in ${delay} min`);
}

export const timetableMinute = value => /^(?:[01]\d|2[0-4]):[0-5]\d$/.test(value || "") ?
    Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;

// Municipal timetables use 24:xx for pickups after the service day's midnight.
export function trackerPickupTime(date, time) {
  return Date.parse(date + "T00:00:00+08:00") + timetableMinute(time) * 60_000;
}

export function relativeWindow(start, end, currentMinute, forecast = false) {
  if (currentMinute < 0) return "";
  const first = timetableMinute(start) - currentMinute, last = timetableMinute(end || start) - currentMinute;
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first || last < 0) return "";
  if (first <= 0) return forecast ? t("目前在預估時段內", "Within the estimated window") : pickupCountdown(0);
  if (first < last && last <= 60) return t(`約 ${first}～${last} 分鐘後`, `in ${first}–${last} min`);
  return pickupCountdown(first);
}

export function pickupUrl(area, row, date, stream = "", days = "") {
  return route("trucks", {area, district: row.district || "", date, stop: row.id, line: row.route_id,
    seq: row.sequence, at: row.time, addr: row.addr, stream: stream === "garbage" ? "general" : stream, days});
}

export function bindPickupShare(panel, pickup) {
  panel.querySelector("[data-copy-pickup]").onclick = async () => {
    const feedback = panel.querySelector("[data-share-feedback]");
    const href = new URL(pickup, location.href).href;
    try {
      await navigator.clipboard.writeText(href);
      feedback.textContent = t("已複製班次連結。", "Pickup link copied.");
    } catch {
      feedback.innerHTML = `<label>${t("複製此連結", "Copy this link")}<input type="text" readonly value="${esc(href)}"></label>`;
      feedback.querySelector("input").select();
    }
  };
}

export function trackPickupLink(area, row, date, stream, days) {
  return `<a class="button" data-track-pickup href="${esc(pickupUrl(area, row, date, stream, days))}">${t("追蹤這班車", "Track this pickup")}</a>`;
}

// Existing browser favorites use one "area|stop" key per scheduled stop.
export function readSavedStops() {
  const byArea = new Map();
  for (const [key, saved] of Object.entries(readLocal("stops", {}))) {
    const separator = key.indexOf("|");
    if (!saved || separator < 1 || separator === key.length - 1) continue;
    const areaId = key.slice(0, separator);
    if (!byArea.has(areaId)) byArea.set(areaId, new Set());
    byArea.get(areaId).add(key.slice(separator + 1));
  }
  return byArea;
}

export function setStopSaved(areaId, stopId, saved) {
  const entries = {...readLocal("stops", {})};
  const key = areaId + "|" + stopId;
  if (saved) entries[key] = true;
  else delete entries[key];
  saveLocal("stops", entries);
}

const pickupSides = {
  opposite: ["正對面", "across the street from it"],
  diagonally_opposite: ["斜對面", "diagonally across the street from it"],
  beside: ["旁邊", "beside it"],
  behind: ["後方", "behind it"],
  in_front: ["前方", "in front of it"],
};

export function houseReferenceNote(row) {
  const reference = row.house_reference;
  if (!reference) return "";
  const [zh, en] = pickupSides[reference.pickup_side];
  return t(`圖釘標示參考門牌「${reference.address}」，收運點在該門牌${zh}。`,
    `The pin marks the reference house at ${reference.address}. The pickup is ${en}.`);
}

export function walkingDirections(row, city = "") {
  let destination = row.addr;
  if (row.house_reference) destination = [city, row.district, row.addr].filter(Boolean).join("");
  else if (Number.isFinite(row.lat) && Number.isFinite(row.lon)) destination = row.lat + "," + row.lon;
  return "https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" + encodeURIComponent(destination);
}

export function loadPlaceSnapshot(id) {
  if (!loaded.has(id)) {
    const path = "./data/snapshots/" + id + ".json";
    const worker = globalThis.navigator?.serviceWorker;
    if (worker && !worker.controller) {
      // A first visit can open a timetable before the installed worker can cache the request.
      worker.addEventListener("controllerchange", () => { void fetch(path).catch(() => {}); }, {once: true});
    }
    loaded.set(
      id,
      json(path).catch((e) => {
        loaded.delete(id);
        throw e;
      }),
    );
  }
  return loaded.get(id);
}

export function distance(a, b, lat, lon) {
  if (![a, b, lat, lon].every(Number.isFinite)) return Infinity;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat - a) * rad) / 2) ** 2 +
    Math.cos(a * rad) *
      Math.cos(lat * rad) *
      Math.sin(((lon - b) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const annotationTables = new WeakMap();
const unknownAnnotation = {unconfirmed: true};
const hasTiming = /星期|禮拜|[週周][一二三四五六日天1-7]|[每隔逢][月週周]|[單雙奇偶][月週周日]|第[一二三四五1-5]+(?:個)?[週周]|[寒暑]假|^[一二三四五六日](?:[、,.][一二三四五六日])+(?:$|收|行)|代清業者/;

// Dates and collection conditions sometimes appear in the municipal address field.
// Read complete reviewed notes. Unknown or conflicting qualifications need local confirmation.
export function stopAnnotation(row, calendar) {
  const config = calendar?.stop_notes;
  if (!config || !row.addr) return;
  let table = annotationTables.get(config);
  if (!table) {
    const notes = new Map(config.rules.flatMap(rule => rule.text.map(text => [text.normalize("NFKC"), rule])));
    table = {notes, rows: new WeakMap()};
    annotationTables.set(config, table);
  }
  if (table.rows.has(row)) return table.rows.get(row);
  const address = row.addr.normalize("NFKC");
  const notes = [...address.matchAll(/[(【]([^()【】]+)[)】]/g)].map(match => match[1].trim());
  // Some sources append “星期四收” or “週一.四.六” outside their parentheses.
  const tail = address.match(/[)】\s]+([^()【】\s]+)$/)?.[1];
  if (tail && (table.notes.has(tail) || hasTiming.test(tail))) notes.push(tail);
  let found;
  for (const text of notes) {
    const rule = table.notes.get(text) || (hasTiming.test(text) && unknownAnnotation);
    if (rule && found && found !== rule) {
      found = unknownAnnotation;
      break;
    }
    if (rule) found = rule;
  }
  table.rows.set(row, found);
  return found;
}

export function timetableQualifier(row) {
  if (row.time_basis === "departure") return t("預定駛離，請提早到站", "Scheduled departure · arrive beforehand");
  if (row.time_basis === "route_window")
    return row.service_months.includes(4) ? t("4–10 月全線清運時段", "Full route, April–October")
      : t("11–3 月全線清運時段", "Full route, November–March");
  if (row.time_basis === "earliest")
    return row.visit_kind === "curbside" ? t("沿街清運最早抵達", "Earliest curbside passage")
      : t("定點清運最早抵達", "Earliest fixed-stop pickup");
  if (row.visit_kind === "locality") return t("社區清運參考時間", "Published time for this locality");
  return "";
}

export function eligible(r, date, stream, itemDays, cal, reportedStreams) {
  if (r.time_basis === "superseded") return false;
  if (r.service_year && Number(date.slice(0, 4)) !== r.service_year) return false;
  if (r.service_months && !r.service_months.includes(Number(date.slice(5, 7)))) return false;
  if (exception(districtCalendar(cal, r.district), date) || exception(cal, date)) return false;
  const day = weekday(date);
  if (itemDays.length && !itemDays.includes(day)) return false;
  const key = stream === "general" ? "garbage" : stream;
  const note = stopAnnotation(r, cal);
  if (note?.unconfirmed || (note?.days && !note.days.includes(day)) ||
      note?.except_days?.includes(day) || (key && note?.unknown_materials)) return false;
  if (!key && note?.extra_days?.includes(day)) return true;
  if (!key && r.service_days?.includes(day)) return true;
  if (r.days) {
    const streams = key ? [key] : Object.keys(r.days);
    return streams.some(material => {
      const correction = r.days_correction?.[material];
      const effective = correction?.published || correction?.verified_from;
      const days = effective && date < effective ? correction.original_days : r.days[material];
      return days?.includes(day);
    });
  }
  if (r.service_days || reportedStreams) return false;
  // Municipality-level unions cannot supply a weekday for an individual stop.
  const plan = dayPlan(cal, undefined, r.district || "", date);
  return plan.status === "scheduled" && !plan.routeBased && (!key || plan.streams.includes(key));
}


// Draw the published sequence only between adjacent stops with known points.
export function mappedStopSegments(rows) {
  const segments = [];
  let segment = [];
  for (const row of rows) {
    if (Number.isFinite(row.lat) && Number.isFinite(row.lon)) {
      segment.push([row.lat, row.lon]);
    } else {
      if (segment.length > 1) segments.push(segment);
      segment = [];
    }
  }
  if (segment.length > 1) segments.push(segment);
  return segments;
}


// Pick a timetable entry for the route shortcut without implying a current vehicle.
export function nearestScheduledWindow(visits, date, now = Date.now()) {
  if (!visits.length) return null;
  const ordered = [...visits].sort((a, b) => a.time.localeCompare(b.time) || a.sequence - b.sequence);
  const local = new Date(now + 8 * 3600000).toISOString();
  if (local.slice(0, 10) !== date) return ordered[0];
  const clock = local.slice(11, 16);
  return ordered.findLast(row => row.time <= clock && clock <= (row.end_time || row.time)) ||
    ordered.find(row => row.time > clock) || ordered.at(-1);
}
