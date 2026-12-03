import { wasteText, wasteLabel } from "./waste-types.js";
import { areaName, route, state, esc, exception, icon, local, offsetDate, t, url, weekday } from "./common.js";
import { dayPlan, districtCalendar } from "./collection-days.js";
import { distance, eligible, loadPlaceSnapshot, stopAnnotation } from "./stop-schedules.js";
import { sourceDates, sourceTitle } from "./provenance.js";

import { bindReminders, rememberReminderFocus, reminderControl, visitReminder } from "./pickup-reminders.js";

const INITIAL_RADIUS = 50;
const materialKeys = ["garbage", "food", "recycling"];
const timePattern = /^(?:[01]\d|2[0-4]):[0-5]\d$/;
const pending = new WeakMap();

// The rectangle is only a download filter. Test each actual point on the sphere below.
function overlaps(boxes, point, radius) {
  if (!boxes || !Number.isFinite(radius)) return true;
  const radiusDegrees = (radius / 6371000) * (180 / Math.PI);
  const lonPadding = Math.abs(point.lat) + radiusDegrees >= 90 ? 180 : radiusDegrees / Math.cos((Math.abs(point.lat) + radiusDegrees) * Math.PI / 180);
  return boxes.some(([south, west, north, east]) =>
    point.lat >= south - radiusDegrees && point.lat <= north + radiusDegrees &&
    point.lon >= west - lonPadding && point.lon <= east + lonPadding);
}

export function nearbySources(guide, homeArea, point, radius = INITIAL_RADIUS) {
  return guide.areas.flatMap(area => [
    {area, kind: "stop", id: area.schedule_source},
    {area, kind: "facility", id: area.facilities_source},
  ]).filter(source => source.id && (source.area.id === homeArea.id ||
    overlaps(guide.nearby_bounds?.[source.id], point, radius)));
}

function facilityPeriods(row, calendar, day, date) {
  const hours = calendar?.facility_hours;
  if (!hours || date < hours.effective_from) return null;
  const operator = (row.operator || "").replace(/\s/g, "");
  const rule = hours.rule.find(entry => entry.operators.includes(operator) && entry.note === row.note);
  if (!rule) return null;
  return rule.period.filter(period => period.days.includes(day)).flatMap(period =>
    period.windows.map(window => {
      const [time, end] = window.split("–");
      return {time, end, streams: rule.streams};
    }));
}

// Municipal timetables use 24:xx for the end of a route's operating day.
function stopPeriods(row, date, yesterday) {
  const start = row.time, end = row.end_time;
  if (!timePattern.test(start || "")) return [{date}];
  const periods = [];
  if (start < "24:00") periods.push({date, time: start, end: end > "24:00" ? "24:00" : end});
  if (start >= "24:00" || end > "24:00") periods.push({
    date: yesterday, time: start >= "24:00" ? "00" + start.slice(2) : "00:00",
    end: end >= "24:00" ? "00" + end.slice(2) : undefined,
  });
  return periods;
}

export function nearbyVisits(guide, feeds, date, point, radius = INITIAL_RADIUS) {
  const visits = [], notices = new Map(), evidence = new Set();
  let uncertain = false;
  const day = weekday(date), yesterday = offsetDate(date, -1);
  for (const {area, kind, snapshot} of feeds) {
    const calendar = guide.calendars?.[area.id];
    const reported = guide.daily_routes?.[area.id]?.reported_streams;
    for (const row of snapshot.records) {
      if (kind === "facility" ? row.kind !== "timed_facility" : row.kind && row.kind !== "stop") continue;
      const meters = distance(point.lat, point.lon, row.lat, row.lon);
      if (!Number.isFinite(meters) || meters > radius + 1e-8) continue;
      const district = districtCalendar(calendar, row.district);
      const noticeOn = when => exception(district, when) || exception(calendar, when);
      if (kind === "facility") {
        const notice = noticeOn(date);
        if (notice) {
          notices.set(notice.source_url, notice.note);
          continue;
        }
        if (calendar?.facility_hours) evidence.add(calendar.facility_hours.source_url);
        const periods = facilityPeriods(row, calendar, day, date);
        if (!periods) uncertain = true;
        for (const period of periods || []) visits.push({area, kind, row, meters, ...period});
        continue;
      }
      const timetable = district || calendar;
      if (!row.days && !row.service_days && timetable?.source_url) evidence.add(timetable.source_url);
      for (const correction of Object.values(row.days_correction || {})) evidence.add(correction.source_url);
      const annotation = stopAnnotation(row, calendar);
      if (annotation) evidence.add(calendar.stop_notes.source_url);
      if (annotation?.unconfirmed) {
        uncertain = true;
        continue;
      }
      for (const period of stopPeriods(row, date, yesterday)) {
        const notice = noticeOn(period.date);
        if (notice) {
          notices.set(notice.source_url, notice.note);
          continue;
        }
        if (!eligible(row, period.date, "", [], calendar, reported)) {
          if (!row.days && !row.service_days) {
            const plan = dayPlan(calendar, undefined, row.district || "", period.date);
            if (reported || plan.status === "unknown" || plan.routeBased) uncertain = true;
          }
          continue;
        }
        if (!period.time) {
          uncertain = true;
          continue;
        }
        const streams = materialKeys.filter(key => eligible(row, period.date, key, [], calendar, reported));
        visits.push({area, kind, row, meters, time: period.time, end: period.end, streams});
      }
    }
  }
  visits.sort((a, b) => a.time.localeCompare(b.time) || a.meters - b.meters ||
    a.row.id.localeCompare(b.row.id) || a.area.id.localeCompare(b.area.id));
  return {visits, notices, evidence, uncertain};
}

const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const lastPickupMinute = visit => minutes(visit.end || visit.time);
const taiwanMinutes = date => Math.floor((Date.now() - Date.parse(date + "T00:00:00+08:00")) / 60000);
const siteKey = v => [v.row.lat, v.row.lon].join(",");

export function selectUpcoming(visits, nowMinutes) {
  const seen = new Set();
  const upcoming = visits.filter(v => {
    const key = siteKey(v);
    if (lastPickupMinute(v) < nowMinutes || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Visits arrive in timetable order. Keep the next local pickup featured,
  // then rank distinct alternatives by their distance from home.
  const byDistance = [...upcoming].sort((a, b) => a.meters - b.meters);
  const next = upcoming.find(v => v.meters <= INITIAL_RADIUS + 1e-8) || byDistance[0];
  const rest = byDistance.filter(v => v !== next);
  const localCount = rest.filter(v => v.meters <= INITIAL_RADIUS + 1e-8).length;
  const others = rest.slice(0, Math.max(3, localCount));
  const farthest = others.at(-1)?.meters ?? 0;
  let radius = INITIAL_RADIUS;
  while (farthest > radius + 1e-8) radius *= 2;
  return {next, radius, others};
}

function countdown(delay) {
  if (delay <= 0) return t("收運中", "Available now");
  const hours = Math.floor(delay / 60), remainder = delay % 60;
  return hours ? t(`還有 ${hours} 小時 ${remainder} 分鐘`, `in ${hours} h ${remainder} min`)
    : t(`還有 ${delay} 分鐘`, `in ${delay} min`);
}

let currentFix;
function visitRow(v, homeArea, origin, reminder, delay) {
  const {row} = v;
  const metresOnFoot = distance(origin.lat, origin.lon, row.lat, row.lon);
  const walk = Math.ceil(metresOnFoot / 80);
  const address = row.addr || row.operator || row.route || row.id;
  const where = [v.area.id !== homeArea.id && areaName(v.area), row.district, row.operator || row.route, row.run]
    .filter(part => part && !address.includes(part)).join(" · ");
  const materials = v.streams.map(key => wasteLabel(key)).join(" ");
  const directions = "https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" +
    encodeURIComponent(row.lat + "," + row.lon);
  return `<li data-stop-id="${esc(row.id)}" data-time="${esc(v.time)}" data-distance="${v.meters}" data-kind="${v.kind}">
    <div class="nearby-when"><strong>${esc(v.time)}${v.end && v.end !== v.time ? "–" + esc(v.end) : ""}</strong>
      ${delay === undefined ? "" : `<span class="nearby-countdown">${icon("clock")}${countdown(delay)}</span>`}</div>
    <div class="nearby-stop"><a href="${url(directions)}">${wasteText(address)}</a>
      <small>${esc([v.kind === "facility" && t("限時收受點", "Timed drop-off"), where].filter(Boolean).join(" · "))}</small>
      <small>${t(`距住家 ${Math.round(v.meters)} 公尺`, `${Math.round(v.meters)} m from home`)} · ${t(`步行約 ${walk} 分鐘`, `~${walk} min walk`)}</small>
      <small>${materials || t("收運類別待確認", "Materials unconfirmed")}</small>${reminderControl(reminder)}</div></li>`;
}

function sourceLinks(sources) {
  return sources.size ? `<details class="nearby-sources"><summary>${t("政府資料", "Government sources")}</summary>
    ${[...sources].filter(Boolean).map(address => `<p><a href="${url(address)}">${wasteText(sourceTitle(address))}</a>${sourceDates(address)}</p>`).join("")}</details>` : "";
}

export async function renderHomeNearby(container, guide, homeArea, date, point, full = false) {
  const token = {};
  pending.set(container, token);
  const active = () => container.isConnected && !container.closest("[hidden]") && pending.get(container) === token;
  container.dataset.nearbyStatus = "loading";
  container.textContent = t("查詢附近班次…", "Finding nearby pickups…");
  const feeds = [], requested = new Set();
  const covered = homeArea.schedule_source || homeArea.facilities_source;
  let result, failed = false;
  let searchRadius = full ? Infinity : INITIAL_RADIUS;
  // Reuse each downloaded timetable. Expand to another municipality only when
  // its published stop bounds can contribute to the displayed alternatives.
  for (;;) {
    const sources = nearbySources(guide, homeArea, point, searchRadius).filter(s => !requested.has(s.id));
    await Promise.all(sources.map(async source => {
      requested.add(source.id);
      try {
        const snapshot = await loadPlaceSnapshot(source.id);
        if (!Array.isArray(snapshot?.records)) throw Error("Missing records");
        feeds.push({...source, snapshot});
      } catch { failed = true; }
    }));
    if (!active()) return;
    result = nearbyVisits(guide, feeds, date, point, searchRadius);
    if (full || selectUpcoming(result.visits, taiwanMinutes(date)).others.length >= 3 || searchRadius === Infinity) break;
    if (nearbySources(guide, homeArea, point, Infinity).every(s => requested.has(s.id))) searchRadius = Infinity;
    else searchRadius *= 2;
  }
  const weeks = new Map();
  function scheduleFor(v) {
    const key = JSON.stringify([v.area.id, v.kind, siteKey(v)]);
    if (!weeks.has(key)) {
      const atSpot = feeds.filter(f => f.area.id === v.area.id && f.kind === v.kind).map(f => ({
        ...f, snapshot: {records: f.snapshot.records.filter(row => row.lat === v.row.lat && row.lon === v.row.lon)},
      }));
      weeks.set(key, Array.from({length: 7}, (_, i) => {
        const day = offsetDate(date, i);
        const {visits, uncertain} = nearbyVisits(guide, atSpot, day, v.row, 0);
        return {date: day, uncertain, visits: visits.map(call => visitReminder(call, day))};
      }));
    }
    return weeks.get(key);
  }
  let limit = 50;
  let nextExpiry = Infinity;
  const allStops = route("home", {district: state.district, pickups: "all"});
  const official = '<a href="' + url(homeArea.tracker_url) + '">' + t("官方清運查詢", "Official collection lookup") + '</a>';
  const walking = `<details class="nearby-origin"><summary>${t("步行時間估算", "Walking time estimates")}</summary>
    <small data-origin></small> <button id="nearby-walk" type="button">${t("使用目前位置估算步行時間", "Use current location for walking times")}</button></details>`;
  const controls = full ? `<div class="filters nearby-filters">
    <label>${t("距住家（公尺）", "Distance from home (m)")}<select id="nearby-distance">
      ${[50, 100, 200, 400, 800].map(meters => `<option value="${meters}"${meters === 100 ? " selected" : ""}>${meters}</option>`).join("")}
      <option value="Infinity">${t("不限", "Unlimited")}</option></select></label>
    <label>${t("排序方式", "Sort by")}<select id="nearby-sort">
      <option value="time">${t("收運時間", "Pickup time")}</option>
      <option value="distance">${t("離家距離", "Distance from home")}</option></select></label>
    <label class="nearby-past"><input type="checkbox" id="nearby-show-past" checked>${t("顯示已結束的班次", "Show past pickups")}</label>
    </div>` : "";
  container.innerHTML = controls + (full ? walking : "") + '<div data-visits></div>' +
    (full ? "" : `<a id="nearby-full" href="${esc(allStops)}">${t("今日全部收運站點", "All pickup stops today")} ${icon("arrow")}</a>`) +
    (!covered ? '<p>' + t("本站尚無此縣市的站點班表。", "A timetable for this municipality is unavailable here.") + ' ' + official + '</p>' : "") +
    (failed ? '<p>' + t("部分班表載入失敗。", "Some timetables could not be loaded.") + ' <button data-retry>' + t("重試", "Retry") + '</button></p>' : "") +
    (result.uncertain ? '<p>' + t("部分站點的當日時間待確認。", "Times are unconfirmed at some sites.") + ' ' + official + '</p>' : "") +
    [...result.notices].map(([href,note]) => '<p><a href="' + url(href) + '">' + wasteText(local(note)) + '</a></p>').join("") +
    `<div class="nearby-tools">${full ? "" : walking}${sourceLinks(new Set([...feeds.map(f => f.snapshot.catalog), ...result.evidence]))}</div>`;
  const output = container.querySelector("[data-visits]");
  const radiusFilter = container.querySelector("#nearby-distance");
  const sortBy = container.querySelector("#nearby-sort");
  const showPast = container.querySelector("#nearby-show-past");
  const walkButton = container.querySelector("#nearby-walk");
  let geoError = "";
  function draw() {
    const restoreFocus = rememberReminderFocus(output);
    const now = taiwanMinutes(date);
    const fix = currentFix && Date.now() - currentFix.time < 300000 ? currentFix : null;
    container.querySelector("[data-origin]").textContent = geoError + (fix ? t("從目前位置", "From current position") : t("從住家", "From home")) +
      t(" · 依直線距離估算", " · straight-line estimate");
    const reminders = new Map();
    const row = (v, delay) => {
      const reminder = visitReminder(v, date);
      reminder.week = () => scheduleFor(v);
      reminders.set(reminder.id, reminder);
      return visitRow(v, homeArea, fix || point, reminder, delay);
    };
    const list = vs => '<ol class="nearby-visits">' + vs.map(v => row(v)).join("") + '</ol>';
    let shown;
    if (full) {
      const max = Number(radiusFilter.value);
      const rows = result.visits.filter(v => v.meters <= max + 1e-8 && (showPast.checked || lastPickupMinute(v) >= now));
      if (sortBy.value === "distance") rows.sort((a, b) => a.meters - b.meters);
      nextExpiry = showPast.checked ? Infinity : rows.reduce((first, v) => Math.min(first, lastPickupMinute(v) + 1), Infinity);
      shown = rows.slice(0, limit);
      output.innerHTML = list(shown) + (rows.length > limit ? '<button data-more>' + t("顯示更多", "Show more") + '</button>' : "");
      output.querySelector("[data-more]")?.addEventListener("click", () => { limit += 50; draw(); });
    } else {
      const {next, others, radius} = selectUpcoming(result.visits, now);
      shown = next ? [next, ...others] : others;
      const featured = next, alternatives = others;
      const expanded = output.querySelector(".nearby-alternatives")?.open;
      output.innerHTML = (featured ? `<ol class="nearby-visits" id="nearby-next">
        ${row(featured, minutes(featured.time) - now)}</ol>` : "") +
        (alternatives.length ? `<details class="nearby-alternatives" ${expanded ? "open" : ""}>
          <summary>${t(`其他站點 · ${radius} 公尺內`, `Other stops within ${radius} m`)}</summary>${list(alternatives)}</details>` : "");
    }
    bindReminders(output, reminders);
    restoreFocus?.();
    if (!shown.length && (full || covered)) {
      let empty = t("今日查無後續的已知收運班次。", "No further pickups found on today’s timetables.");
      if (full) empty = showPast.checked ? t("查無符合的收運班次。", "No matching pickups.")
        : t("此範圍內找不到尚未結束的班次。", "No remaining pickups found within this distance.");
      output.insertAdjacentHTML("beforeend", `<p>${empty}</p>`);
    }
    container.querySelector(".nearby-origin").hidden = !shown.length;
    for (const id of new Set(shown.filter(v => v.kind === "facility").map(v => v.area.id))) {
      const scope = local(guide.calendars[id]?.facility_hours?.scope);
      if (scope) output.insertAdjacentHTML("beforeend", "<p>" + wasteText(scope) + "</p>");
    }
    if (shown.some(v => v.area.id !== homeArea.id)) output.insertAdjacentHTML("beforeend", "<p>" + t("跨縣市交付前，請確認當地收受規定。", "Check local acceptance rules for stops outside your municipality.") + "</p>");
    container.dataset.nearbyStatus = failed ? "partial" : shown.length ? "ready" : covered ? "empty" : "unavailable";
  }
  container.querySelector(".nearby-filters")?.addEventListener("change", () => { limit = 50; draw(); });
  walkButton.onclick = () => {
    const unavailable = () => {
      if (!active()) return;
      walkButton.disabled = false;
      geoError = t("無法定位。", "Location unavailable. ");
      draw();
    };
    if (!navigator.geolocation) return unavailable();
    walkButton.disabled = true;
    navigator.geolocation.getCurrentPosition(({coords}) => {
      if (!active()) return;
      currentFix = {lat: coords.latitude, lon: coords.longitude, time: Date.now()};
      geoError = "";
      walkButton.disabled = false;
      draw();
    }, unavailable, {enableHighAccuracy: true, maximumAge: 30000, timeout: 10000});
  };
  if (!currentFix || Date.now() - currentFix.time >= 300000) {
    navigator.permissions?.query({name: "geolocation"}).then(permission => {
      if (permission.state === "granted" && active() && !walkButton.disabled) walkButton.click();
    }).catch(() => {});
  }
  container.querySelector("[data-retry]")?.addEventListener("click", () => renderHomeNearby(container, guide, homeArea, date, point, full));
  draw();
  function tick() {
    if (!active()) return;
    const now = taiwanMinutes(date);
    if (!full && Number.isFinite(searchRadius) && !failed && selectUpcoming(result.visits, now).others.length < 3) {
      renderHomeNearby(container, guide, homeArea, date, point);
      return;
    }
    if (!full || now >= nextExpiry) draw();
    setTimeout(tick, 60000 - Date.now() % 60000);
  }
  setTimeout(tick, 60000 - Date.now() % 60000);
}
