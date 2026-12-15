import { materialOrder, wasteText, wasteLabel } from "./waste-types.js";
import { areaName, route, state, esc, exception, icon, local, offsetDate, t, url, weekday } from "./common.js";
import { dayPlan, districtCalendar } from "./collection-days.js";
import { distance, eligible, houseReferenceNote, loadPlaceSnapshot, pickupCountdown, readSavedStops, setStopSaved, stopAnnotation, timetableMinute, timetableQualifier, trackPickupLink, walkingDirections } from "./stop-schedules.js";
import { sourceDates, sourceTitle } from "./provenance.js";

import { bindReminders, rememberReminderFocus, reminderControl, reminderPanel, visitReminder } from "./pickup-reminders.js";

const INITIAL_RADIUS = 50;
const OTHER_MUNICIPALITY_RADIUS = 400;
const PREVIEW_SIZE = 4;
const materialKeys = ["garbage", "food", "recycling"];
const timePattern = /^(?:[01]\d|2[0-4]):[0-5]\d$/;
const activeSearch = new WeakMap();

function searchRadiusFor(areaId, homeAreaId, radius) {
  return homeAreaId && areaId !== homeAreaId ? Math.min(radius, OTHER_MUNICIPALITY_RADIUS) : radius;
}

// The rectangle is only a download filter. Test each actual point on the sphere below.
function overlaps(boxes, point, radius) {
  if (boxes?.length === 0) return false;
  if (!boxes || !Number.isFinite(radius)) return true;
  const radiusDegrees = (radius / 6371000) * (180 / Math.PI);
  const lonPadding = Math.abs(point.lat) + radiusDegrees >= 90 ? 180 : radiusDegrees / Math.cos((Math.abs(point.lat) + radiusDegrees) * Math.PI / 180);
  return boxes.some(([south, west, north, east]) =>
    point.lat >= south - radiusDegrees && point.lat <= north + radiusDegrees &&
    point.lon >= west - lonPadding && point.lon <= east + lonPadding);
}

export function nearbySources(guide, homeArea, point, radius = INITIAL_RADIUS, savedStops) {
  return guide.areas.flatMap(area => [
    {area, kind: "stop", id: area.schedule_source},
    {area, kind: "facility", id: area.facilities_source},
  ]).filter(({area, kind, id}) => {
    if (!id) return false;
    if (kind === "stop" && savedStops?.has(area.id)) return true;
    if (!point) return area.id === homeArea.id;
    return overlaps(guide.nearby_bounds?.[id], point, searchRadiusFor(area.id, homeArea.id, radius));
  });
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

export function nearbyVisits(guide, feeds, date, point, radius = INITIAL_RADIUS, {savedStops, homeAreaId = point?.area, district} = {}) {
  const visits = [], notices = new Map(), evidence = new Set();
  let uncertain = false;
  const day = weekday(date), yesterday = offsetDate(date, -1);
  for (const {area, kind, snapshot} of feeds) {
    const areaRadius = searchRadiusFor(area.id, homeAreaId, radius);
    const calendar = guide.calendars?.[area.id];
    const reported = guide.daily_routes?.[area.id]?.reported_streams;
    const savedIds = kind === "stop" ? savedStops?.get(area.id) : undefined;
    for (const row of snapshot.records) {
      if (kind === "facility" ? row.kind !== "timed_facility" : row.kind && row.kind !== "stop") continue;
      const saved = savedIds?.has(row.id) ?? false;
      const mapped = Number.isFinite(row.lat) && Number.isFinite(row.lon);
      if (!mapped && point && (kind !== "stop" || !saved)) continue;
      const meters = point ? distance(point.lat, point.lon, row.lat, row.lon) : Infinity;
      if (!saved) {
        if (point && meters > areaRadius + 1e-8) continue;
        if (!point && (area.id !== homeAreaId || (district && row.district && district !== row.district))) continue;
      }
      const localCalendar = districtCalendar(calendar, row.district);
      const noticeOn = when => exception(localCalendar, when) || exception(calendar, when);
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
      const timetable = localCalendar || calendar;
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
        visits.push({area, kind, row, meters, saved, serviceDate: period.date, time: period.time, end: period.end, streams});
      }
    }
  }
  visits.sort((a, b) => a.time.localeCompare(b.time) || a.meters - b.meters ||
    a.row.id.localeCompare(b.row.id) || a.area.id.localeCompare(b.area.id));
  return {visits, notices, evidence, uncertain};
}

export function scheduledVisitAddress(guide, area, kind, row, pickup) {
  if (!Number.isSafeInteger(pickup) || pickup % 60 !== 0) return null;
  const wall = new Date((pickup + 8 * 3600) * 1000);
  if (!Number.isFinite(wall.getTime())) return null;
  const local = wall.toISOString();
  const feed = {area: {id: area}, kind, snapshot: {records: [row]}};
  const {visits} = nearbyVisits(guide, [feed], local.slice(0, 10), null, 0, {homeAreaId: area});
  return visits.some(visit => visit.time === local.slice(11, 16)) ? row.addr || row.operator || row.route || row.id : null;
}

const lastPickupMinute = visit => timetableMinute(visit.end || visit.time);
const taiwanMinutes = date => Math.floor((Date.now() - Date.parse(date + "T00:00:00+08:00")) / 60000);
const siteKey = v => Number.isFinite(v.row.lat) && Number.isFinite(v.row.lon)
  ? [v.row.lat, v.row.lon, v.row.house_reference ? v.row.addr : ""].join(",") : JSON.stringify([v.area.id, v.row.district, v.row.addr || v.row.id]);

export function siteReminderWeek(guide, feeds, date, visit) {
  const site = siteKey(visit);
  const atSpot = feeds.filter(f => f.area.id === visit.area.id && f.kind === visit.kind).map(f => ({
    ...f, snapshot: {records: f.snapshot.records.filter(row => siteKey({area: f.area, row}) === site)},
  }));
  const home = Number.isFinite(visit.row.lat) && Number.isFinite(visit.row.lon) ? visit.row : null;
  return Array.from({length: 7}, (_, i) => {
    const day = offsetDate(date, i);
    const {visits, uncertain} = nearbyVisits(guide, atSpot, day, home, 0, {homeAreaId: visit.area.id});
    return {date: day, uncertain, visits: visits.map(call => visitReminder(call, day))};
  });
}

export function selectUpcoming(visits, nowMinutes) {
  const seen = new Set();
  const firstAtSite = v => {
    const key = siteKey(v);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  // Visits arrive in timetable order. Reserve each saved site before considering
  // other runs at the same coordinates, even if an unsaved run comes earlier.
  const upcoming = visits.filter(v => lastPickupMinute(v) >= nowMinutes);
  const selected = upcoming.filter(v => v.saved && firstAtSite(v)).slice(0, PREVIEW_SIZE);
  if (selected.length < PREVIEW_SIZE) {
    const remaining = upcoming.filter(firstAtSite);
    const nextLocal = remaining.find(v => v.meters <= INITIAL_RADIUS + 1e-8);
    if (nextLocal) selected.push(nextLocal);
    remaining.sort((a, b) => a.meters - b.meters);
    selected.push(...remaining.filter(v => v !== nextLocal).slice(0, PREVIEW_SIZE - selected.length));
  }
  const [next, ...others] = selected;
  // Saved sites stay visible even outside the local search. A distant favorite
  // must not make the initial search cover the entire municipality.
  const farthest = Math.max(0, ...selected.filter(v => !v.saved).map(v => v.meters).filter(Number.isFinite));
  let radius = INITIAL_RADIUS;
  while (farthest > radius + 1e-8) radius *= 2;
  return {next, radius, others};
}

function refreshSavedStopButtons(container) {
  const saved = readSavedStops();
  for (const button of container.querySelectorAll("button[data-save]")) {
    const pressed = saved.get(button.dataset.area)?.has(button.dataset.save) ?? false;
    if (button.getAttribute("aria-pressed") === String(pressed)) continue;
    button.setAttribute("aria-pressed", String(pressed));
    button.querySelector("span").textContent = pressed ? t("取消儲存", "Unsave stop") : t("儲存站點", "Save stop");
  }
}

const radii = [50, 100, 200, 400, 800];
const searchDistance = meters => radii.find(value => value >= meters - 1e-8) ?? Infinity;

let currentFix;
function visitRow(v, homeArea, origin, reminder, delay, expanded) {
  const {row} = v;
  const meters = Math.round(v.meters);
  const homeDistance = Number.isFinite(v.meters) ? (row.house_reference ?
    t(`參考門牌距住家 ${meters} 公尺`, `${meters} m from home to the reference house`) :
    t(`距住家 ${meters} 公尺`, `${meters} m from home`)) : "";
  const walk = Math.ceil(distance(origin?.lat, origin?.lon, row.lat, row.lon) / 80);
  const reference = esc(houseReferenceNote(row)) || (row.point_basis === "house_number" && t("以門牌參考位置計算", "Approximate house-number location"));
  const walking = row.house_reference ? t(`步行至參考門牌約 ${walk} 分鐘`, `~${walk} min walk to the reference house`) :
    t(`步行約 ${walk} 分鐘`, `~${walk} min walk`);
  const distances = [reference, homeDistance, Number.isFinite(walk) && walking].filter(Boolean);
  const address = row.addr || row.operator || row.route || row.id;
  const where = [v.area.id !== homeArea.id && areaName(v.area), row.district, row.operator || row.route, row.run]
    .filter(part => part && !address.includes(part)).join(" · ");
  const materials = materialOrder.filter(key => v.streams.includes(key)).map(key => wasteLabel(key)).join(" ");
  const track = v.kind === "stop" ? trackPickupLink(v.area.id, row, v.serviceDate, v.streams.length === 1 ? v.streams[0] : "") : "";
  const directions = `<a class="button" data-directions href="${url(walkingDirections(row, v.area.name_zh))}">${icon("pin")}${t("步行路線", "Walking directions")}</a>`;
  const reminderFirst = delay > 30;
  const actions = `<div class="actions">${reminderFirst ? "" : track}${directions}
    ${track ? `<button type="button" class="button" data-area="${esc(v.area.id)}" data-save="${esc(row.id)}">${icon("star")}<span></span></button>` : ""}${reminderFirst ? track : ""}</div>`;
  const featured = delay !== undefined;
  const type = v.kind === "facility" ? t("限時收受點", "Timed drop-off") :
    timetableQualifier(row) || (!featured && t("收運站點", "Pickup stop"));
  const duration = v.end && v.end !== v.time ? "–" + esc(v.end) : "";
  const basis = t("班表", "Scheduled");
  const countdown = featured ? `<span class="nearby-countdown">${icon("clock")}${delay > 0 ? basis + " · " : ""}${pickupCountdown(delay)}</span>` : "";
  const when = `<span class="nearby-when">${type ? `<small>${type}</small>` : ""}<strong>${esc(v.time)}${duration}</strong>${countdown}</span>`;
  const details = `${distances.length ? `<small>${distances.join(" · ")}</small>` : ""}
    <small class="stop-materials">${materials || t("收運類別待確認", "Materials unconfirmed")}</small>`;
  const routeLabel = where ? `<small>${esc(where)}</small>` : "";
  const controls = featured && !reminderFirst ? actions + reminderControl(reminder) : reminderControl(reminder) + actions;
  return `<li data-stop-id="${esc(row.id)}" data-place-area="${esc(v.area.id)}" data-time="${esc(v.time)}"${homeDistance ? ` data-distance="${v.meters}"` : ""} data-kind="${v.kind}" data-priority="${delay > 30 ? "reminder" : "travel"}">
    ${featured ? `${when}<div class="nearby-stop"><a href="${url(walkingDirections(row, v.area.name_zh))}">${wasteText(address)}</a>
      ${details}${routeLabel}${controls}</div>` :
      `<details class="visit-options" data-visit-id="${esc(reminder.id)}" ${expanded ? "open" : ""}>
        <summary>${when}<span>${wasteText(address)}</span>${details}</summary>
        <div class="nearby-stop">${routeLabel}${controls}</div>
      </details>`}
    </li>`;
}

function sourceLinks(sources) {
  return sources.size ? `<details class="nearby-sources"><summary>${t("政府資料", "Government sources")}</summary>
    ${[...sources].filter(Boolean).map(address => `<p><a href="${url(address)}">${wasteText(sourceTitle(address))}</a>${sourceDates(address)}</p>`).join("")}</details>` : "";
}

export async function renderHomeNearby(container, guide, homeArea, date, point, full = false) {
  const search = {limit: 50, editors: new Map(), ...activeSearch.get(container)};
  activeSearch.set(container, search);
  const active = () => container.isConnected && !container.closest("[hidden]") && activeSearch.get(container) === search;
  container.dataset.nearbyStatus = "loading";
  const previousFilters = container.querySelector(".nearby-filters");
  if (!previousFilters) container.textContent = t("查詢收運班次…", "Finding pickups…");
  const feeds = [], requested = new Set();
  const localSources = [homeArea.schedule_source, homeArea.facilities_source].filter(Boolean);
  const covered = localSources.some(id => {
    if (!point) return true;
    if (id === homeArea.schedule_source && state.district && homeArea.mapped_schedule_districts) {
      return homeArea.mapped_schedule_districts.includes(state.district);
    }
    return guide.nearby_bounds?.[id]?.length !== 0;
  });
  let result, failed = false;
  const savedStops = readSavedStops();
  const scope = {savedStops, homeAreaId: homeArea.id, district: state.district};
  let searchRadius = point && !full ? INITIAL_RADIUS : Infinity;
  // Reuse each downloaded timetable. Expand to another municipality only when
  // its published stop bounds can contribute to the displayed alternatives.
  for (;;) {
    const sources = nearbySources(guide, homeArea, point, searchRadius, savedStops).filter(s => !requested.has(s.id));
    await Promise.all(sources.map(async source => {
      requested.add(source.id);
      try {
        const snapshot = await loadPlaceSnapshot(source.id);
        if (!Array.isArray(snapshot?.records)) throw Error("Missing records");
        feeds.push({...source, snapshot});
      } catch { failed = true; }
    }));
    if (!active()) return;
    result = nearbyVisits(guide, feeds, date, point, searchRadius, scope);
    if (searchRadius === Infinity || selectUpcoming(result.visits, taiwanMinutes(date)).others.length === PREVIEW_SIZE - 1) break;
    if (nearbySources(guide, homeArea, point, Infinity).every(s => requested.has(s.id))) searchRadius = Infinity;
    else searchRadius *= 2;
  }
  const weeks = new Map();
  function scheduleFor(v) {
    const key = JSON.stringify([v.area.id, v.kind, siteKey(v)]);
    if (!weeks.has(key)) weeks.set(key, siteReminderWeek(guide, feeds, date, v));
    return weeks.get(key);
  }
  let nextExpiry = Infinity;
  const allStops = point ? route("home", {district: state.district, pickups: "all"}) : route("trucks", {district: state.district, date});
  const official = '<a href="' + url(homeArea.tracker_url) + '">' + t("官方清運查詢", "Official collection lookup") + '</a>';
  const localList = route("trucks", {area: homeArea.id, district: state.district, date});
  const coverage = !localSources.length ? t("本站尚無此縣市的站點班表。", "A timetable for this municipality is unavailable here.") :
    !covered ? t("請依站名查詢當地清運班表。", "Find the local pickup timetable by stop name.") +
      ' <a href="' + esc(localList) + '">' + t("查看當地站點", "Browse local stops") + '</a>' : "";
  const walking = point ? `<details class="nearby-origin"><summary>${t("步行時間估算", "Walking time estimates")}</summary>
    <small data-origin></small> <button id="nearby-walk" type="button">${t("使用目前位置估算步行時間", "Use current location for walking times")}</button></details>` : "";
  const initialRadius = searchDistance(Math.max(100, selectUpcoming(result.visits, taiwanMinutes(date)).radius));
  const controls = full ? `<div class="filters nearby-filters">
    <label>${t("距住家（公尺）", "Distance from home (m)")}<select id="nearby-distance">
      ${radii.map(meters => `<option value="${meters}"${meters === initialRadius ? " selected" : ""}>${meters}</option>`).join("")}
      <option value="Infinity"${initialRadius === Infinity ? " selected" : ""}>${t("不限", "Unlimited")}</option></select></label>
    <label>${t("排序方式", "Sort by")}<select id="nearby-sort">
      <option value="time">${t("收運時間", "Pickup time")}</option>
      <option value="distance">${t("離家距離", "Distance from home")}</option></select></label>
    <label class="nearby-past"><input type="checkbox" id="nearby-show-past" checked>${t("顯示已結束的班次", "Show past pickups")}</label>
    </div>` : "";
  const openVisits = () => new Set([...container.querySelectorAll(".visit-options[open]")].map(el => el.dataset.visitId));
  let previousExpanded = openVisits();
  const options = full ? `<div class="nearby-options">${controls}${walking}</div>` : "";
  container.innerHTML = options + '<div data-visits></div>' +
    (full ? "" : `<a id="nearby-full" href="${esc(allStops)}"><span>${point ? "" : t("查看垃圾車地圖", "View truck map")}</span> ${icon("arrow")}</a>`) +
    (coverage ? '<p data-nearby-coverage>' + coverage + ' ' + official + '</p>' : "") +
    (failed ? '<p>' + t("部分班表載入失敗。", "Some timetables could not be loaded.") + ' <button data-retry>' + t("重試", "Retry") + '</button></p>' : "") +
    (result.uncertain ? '<p>' + t("部分站點的當日時間待確認。", "Times are unconfirmed at some sites.") + ' ' + official + '</p>' : "") +
    [...result.notices].map(([href,note]) => '<p><a href="' + url(href) + '">' + wasteText(local(note)) + '</a></p>').join("") +
    `<div class="nearby-tools">${full ? "" : walking}${sourceLinks(new Set([...feeds.map(f => f.snapshot.catalog), ...result.evidence]))}</div>`;
  const output = container.querySelector("[data-visits]");
  const radiusFilter = container.querySelector("#nearby-distance");
  const sortBy = container.querySelector("#nearby-sort");
  const showPast = container.querySelector("#nearby-show-past");
  if (previousFilters) {
    radiusFilter.value = previousFilters.querySelector("#nearby-distance").value;
    sortBy.value = previousFilters.querySelector("#nearby-sort").value;
    showPast.checked = previousFilters.querySelector("#nearby-show-past").checked;
  }
  const walkButton = container.querySelector("#nearby-walk");
  let geoError = "", currentVisit;
  function updateHeading(next) {
    const heading = container.parentElement.querySelector("#home-nearby-heading");
    const title = next?.saved ? t("已收藏站點", "Saved stop") : point
      ? t("住家附近下一班", "Next pickup near home") : state.district
      ? t("區內班表示例", "District timetable example") : t("全市班表示例", "Citywide timetable example");
    const label = next && next.area.id !== homeArea.id ? title + " · " + areaName(next.area) : title;
    if (heading.textContent !== label) heading.textContent = label;
  }
  function draw() {
    const restoreFocus = rememberReminderFocus(output);
    const expandedRows = previousExpanded ?? openVisits();
    previousExpanded = null;
    const focused = document.activeElement;
    const visit = focused.closest("[data-stop-id]");
    const action = [".visit-options > summary", "[data-track-pickup]", "[data-save]", "[data-directions]", ".nearby-stop > a"].find(s => focused.matches(s));
    const focusSummary = focused.matches(".nearby-alternatives > summary");
    const now = taiwanMinutes(date);
    const fix = point && currentFix && Date.now() - currentFix.time < 300000 ? currentFix : null;
    if (walkButton) container.querySelector("[data-origin]").textContent = geoError + (fix ? t("從目前位置", "From current position") : t("從住家", "From home")) +
      t(" · 依直線距離估算", " · straight-line estimate");
    const reminders = new Map();
    const row = (v, delay) => {
      const reminder = reminderPanel(v, date, () => scheduleFor(v), search.editors);
      reminders.set(reminder.id, reminder);
      return visitRow(v, homeArea, fix || point, reminder, delay, expandedRows.has(reminder.id));
    };
    const list = vs => '<ol class="nearby-visits">' + vs.map(v => row(v)).join("") + '</ol>';
    let shown;
    if (full) {
      const max = Number(radiusFilter.value);
      const rows = result.visits.filter(v => Number.isFinite(v.meters) && v.meters <= max + 1e-8 && (showPast.checked || lastPickupMinute(v) >= now));
      if (sortBy.value === "distance") rows.sort((a, b) => a.meters - b.meters);
      shown = rows.slice(0, search.limit);
      const beyond = result.visits.filter(v => v.saved && (!Number.isFinite(v.meters) || v.meters > max + 1e-8)
        && (showPast.checked || lastPickupMinute(v) >= now));
      nextExpiry = showPast.checked ? Infinity : [...rows, ...beyond].reduce((first, v) => Math.min(first, lastPickupMinute(v) + 1), Infinity);
      // Keep Home's first pickup above the chronological list. Also bring
      // any preview alternative beyond page one into view, without duplicates.
      const preview = selectUpcoming(result.visits, now);
      const featured = search.filtered ? [] : [preview.next, ...preview.others].filter(v =>
        v && rows.includes(v) && (v === preview.next || !shown.includes(v)));
      const separate = beyond.length ? `<h3>${t("範圍外或無座標的已收藏站點", "Saved stops outside this range or without coordinates")}</h3>${list(beyond)}` : "";
      const feature = featured.length ? `<h3>${t("首頁顯示的班次", "Pickup shown on Home")}</h3>${list(featured)}` : "";
      const remaining = shown.filter(v => !featured.includes(v));
      const local = remaining.length && (feature || separate) ? `<h3>${t("範圍內的班次", "Local timetable")}</h3>` : "";
      output.innerHTML = feature + separate + local + list(remaining) +
        (rows.length > search.limit ? '<button data-more>' + t("顯示更多", "Show more") + '</button>' : "");
      if (!shown.length) {
        const nearest = result.visits.reduce((meters, v) =>
          (showPast.checked || lastPickupMinute(v) >= now) && v.meters > max ? Math.min(meters, v.meters) : meters, Infinity);
        if (Number.isFinite(nearest)) {
          const range = searchDistance(nearest);
          const more = document.createElement("button");
          more.textContent = Number.isFinite(range) ? t(`擴大至 ${range} 公尺`, `Search within ${range} m`)
            : t("不限距離", "Show all distances");
          more.onclick = () => { radiusFilter.value = String(range); draw(); radiusFilter.focus(); };
          output.prepend(more);
        }
      }
      shown = [...remaining, ...beyond, ...featured];
      output.querySelector("[data-more]")?.addEventListener("click", () => {
        const previous = new Set(reminders.keys());
        search.limit += 50;
        draw();
        const firstNew = [...output.querySelectorAll("[data-visit-id]")].find(el => !previous.has(el.dataset.visitId));
        firstNew?.querySelector("summary")?.focus();
      });
    } else {
      const {next, others, radius} = selectUpcoming(result.visits, now);
      currentVisit = next;
      updateHeading(next);
      const overview = container.closest(".home-overview");
      if (overview?.dataset.status === "scheduled" && !point) {
        const panel = container.parentElement;
        if (next?.saved && panel !== overview.firstElementChild) overview.prepend(panel);
        if (!next?.saved && panel === overview.firstElementChild) overview.append(panel);
      }
      if (point) {
        const meters = searchDistance(Math.max(100, radius));
        container.querySelector("#nearby-full span").textContent = !Number.isFinite(meters)
          ? t("今日全部站點 · 不限距離", "Today’s pickups at any distance") : t(`今日 ${meters} 公尺內的站點`, `Today’s pickups within ${meters} m`);
      }
      shown = next ? [next, ...others] : others;
      const featured = next, alternatives = others;
      const expanded = output.querySelector(".nearby-alternatives")?.open;
      const otherLabel = point && !alternatives.some(v => v.saved)
        ? t(`其他站點 · ${radius} 公尺內`, `Other stops within ${radius} m`) : t("其他站點", "Other stops");
      output.innerHTML = (featured ? `<ol class="nearby-visits" id="nearby-next">
        ${row(featured, timetableMinute(featured.time) - now)}</ol>` : "") +
        (alternatives.length ? `<details class="nearby-alternatives" ${expanded ? "open" : ""}>
          <summary>${otherLabel}</summary>${list(alternatives)}</details>` : "");
    }
    refreshSavedStopButtons(output);
    bindReminders(output, reminders);
    restoreFocus?.();
    if (focusSummary) output.querySelector(".nearby-alternatives > summary")?.focus({preventScroll: true});
    if (visit && action && !focused.isConnected) {
      const same = [...output.querySelectorAll("[data-stop-id]")].find(el =>
        ["placeArea", "stopId", "time"].every(key => el.dataset[key] === visit.dataset[key]));
      (same?.querySelector(action) || radiusFilter || document.getElementById("home-nearby-heading"))?.focus({preventScroll: true});
    }
    if (!shown.length && (full || covered)) {
      let empty = t("今日查無後續的已知收運班次。", "No further pickups found on today’s timetables.");
      if (full) empty = showPast.checked ? t("查無符合的收運班次。", "No matching pickups.")
        : t("此範圍內找不到尚未結束的班次。", "No remaining pickups found within this distance.");
      output.insertAdjacentHTML("beforeend", `<p>${empty}</p>`);
    }
    if (walkButton) walkButton.closest("details").hidden = !shown.length;
    for (const id of new Set(shown.filter(v => v.kind === "facility").map(v => v.area.id))) {
      const scope = local(guide.calendars[id]?.facility_hours?.scope);
      if (scope) output.insertAdjacentHTML("beforeend", "<p>" + wasteText(scope) + "</p>");
    }
    if (shown.some(v => v.area.id !== homeArea.id)) output.insertAdjacentHTML("beforeend", "<p>" + t("跨縣市交付前，請確認當地收受規定。", "Check local acceptance rules for stops outside your municipality.") + "</p>");
    container.dataset.nearbyStatus = failed ? "partial" : shown.length ? "ready" : covered ? "empty" : "unavailable";
  }
  output.addEventListener("click", event => {
    const button = event.target.closest("button[data-save]");
    if (!button) return;
    const saving = button.getAttribute("aria-pressed") !== "true";
    const {area, save: stopId} = button.dataset;
    setStopSaved(area, stopId, saving);
    const meters = Number(button.closest("[data-stop-id]").dataset.distance ?? Infinity);
    const max = full ? Number(radiusFilter.value) : Infinity;
    if (!saving && point && (!Number.isFinite(meters) || meters > searchRadiusFor(area, homeArea.id, max) + 1e-8)) {
      renderHomeNearby(container, guide, homeArea, date, point, full);
      return;
    }
    refreshSavedStopButtons(output);
    // Keep the same controls for immediate undo. The next countdown refresh
    // ranks the new set of saved visits and drops any newly out-of-area ones.
    scope.savedStops = readSavedStops();
    if (currentVisit?.kind === "stop" && currentVisit.row.id === stopId && currentVisit.area.id === area) {
      currentVisit.saved = scope.savedStops.get(area)?.has(stopId) ?? false;
      updateHeading(currentVisit);
    }
    result = nearbyVisits(guide, feeds, date, point, searchRadius, scope);
  });
  container.querySelector(".nearby-filters")?.addEventListener("change", () => {
    const scrolled = container.getBoundingClientRect().top < 0;
    search.filtered = true;
    search.limit = 50;
    draw();
    if (scrolled) container.scrollIntoView({block: "start"});
  });
  walkButton?.addEventListener("click", () => {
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
  });
  if (walkButton && (!currentFix || Date.now() - currentFix.time >= 300000)) {
    navigator.permissions?.query({name: "geolocation"}).then(permission => {
      if (permission.state === "granted" && active() && !walkButton.disabled) walkButton.click();
    }).catch(() => {});
  }
  container.querySelector("[data-retry]")?.addEventListener("click", () => renderHomeNearby(container, guide, homeArea, date, point, full));
  draw();
  function tick() {
    if (!active()) return;
    const now = taiwanMinutes(date);
    if (Number.isFinite(searchRadius) && !failed && selectUpcoming(result.visits, now).others.length < PREVIEW_SIZE - 1) {
      renderHomeNearby(container, guide, homeArea, date, point);
      return;
    }
    if (!full || now >= nextExpiry) draw();
    setTimeout(tick, 60000 - Date.now() % 60000);
  }
  setTimeout(tick, 60000 - Date.now() % 60000);
}
