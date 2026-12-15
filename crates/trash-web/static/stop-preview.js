import {createPickupMap, markPickupJunction} from "./truck-map.js";
import { areaName, esc, exception, icon, local, offsetDate, route, t, today, url, weekday, shortWeekday } from "./common.js";
import { siteReminderWeek } from "./home-nearby.js";
import { bindReminders, reminderControl, reminderOpensAt, reminderPanel, reminderWindowNote } from "./pickup-reminders.js";
import { trackerReminderControl } from "./tracker-alerts.js";
import { cleanbusRouteStatus, hsinchuStopStatus, tainanStopStatus, keelungRouteStatus, countyRoutePicker, pickupTrackerLinks, taoyuanStopPicker } from "./pickup-services.js";
import { districtCalendar } from "./collection-days.js";
import { bindPickupShare, eligible, houseReferenceNote, loadPlaceSnapshot, mappedStopSegments, pickupUrl, relativeWindow, timetableMinute, timetableQualifier, walkingDirections } from "./stop-schedules.js";
import { ministryStopCard, showMinistryStop } from "./ministry-stop.js";
import { bindJunctionLookup, junctionControl, junctionStreets } from "./junction-lookup.js";
import { permitted } from "./gps.js";
import { recentPositions } from "./run-observations.js";
import { wasteLabel } from "./waste-types.js";
import { chiayiVisit, watchChiayiVisit } from "./chiayi-live.js";
import { scopedCityEstimate, watchGushanVisit } from "./gushan-live.js";
import { watchNewTaipeiVisit } from "./new-taipei-live.js";
import { taichungVisit, watchTaichungVisit } from "./taichung-live.js";
import { tainanTrip, watchTainanVisit } from "./tainan-live.js";

const materials = ["general", "recycling", "food"];
const hasPoint = row => Number.isFinite(row.lat) && Number.isFinite(row.lon);
const windowOf = (start, end) => start && end && start !== end ? start + "–" + end : start || "—";
const relativeClock = (start, end, kind) =>
  `<small data-relative-window="${kind}" data-start="${esc(start)}" data-end="${esc(end || start)}" hidden></small>`;
const localTime = ms => new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
}).format(ms);

export function publishedStreetShape(snapshot, area, stop, stream, date) {
  const digest = snapshot.street_shape_schedule_sha256;
  if (!/^[0-9a-f]{64}$/.test(digest || "") || !Array.isArray(snapshot.street_shapes)) return null;
  const matches = snapshot.street_shapes.filter(s => s?.area === area.id && s.schedule_source === snapshot.source_id &&
    s.schedule_source === area.schedule_source && s.schedule_sha256 === digest && s.route === stop.route_id &&
    s.run === (stop.run || "") && s.stream === (stream === "general" ? "garbage" : stream) &&
    s.valid_from <= date && date <= s.valid_through && Array.isArray(s.weekdays) && s.weekdays.includes(weekday(date)) &&
    ["operator_verified", "public_sample"].includes(s.evidence_kind) &&
    /^street-shape-[0-9a-f]{64}$/.test(s.asset) && s.attribution && url(s.source_url) !== "#" && url(s.license_url) !== "#");
  return matches.length === 1 ? matches[0] : null;
}

export function publishedStreetGeometry(entry, asset) {
  for (const field of ["version", "area", "schedule_source", "schedule_sha256", "evidence_kind", "route", "run",
    "stream", "valid_from", "valid_through", "source_url", "license_url", "attribution"]) {
    if (asset?.[field] !== entry[field]) return null;
  }
  if (!asset || JSON.stringify(asset.weekdays) !== JSON.stringify(entry.weekdays)) return null;
  const geometry = asset.geometry;
  const parts = geometry?.type === "LineString" ? [geometry.coordinates] :
    geometry?.type === "MultiLineString" ? geometry.coordinates : null;
  if (!Array.isArray(parts) || !parts.length || parts.some(line => !Array.isArray(line) || line.length < 2 ||
    line.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite) ||
      p[0] < 116 || p[0] > 124 || p[1] < 20 || p[1] > 27) ||
    !line.some(p => p[0] !== line[0][0] || p[1] !== line[0][1]))) return null;
  return geometry;
}

function mapRoute(element, stops, selected, ordered, hasMapOverlay, linkTimetable) {
  const mapped = stops.filter(hasPoint);
  if (!globalThis.L || (!mapped.length && !hasMapOverlay)) {
    element.hidden = true;
    return {};
  }
  const map = createPickupMap(element);
  const bounds = L.latLngBounds([]);
  let timetableLine, streetLine;
  if (mapped.length && linkTimetable) {
    timetableLine = L.polyline(mappedStopSegments(stops), {color: "#426b59", weight: 2, dashArray: "5 6", interactive: false}).addTo(map);
  }
  let selectedMarker;
  for (const row of mapped) {
    const target = row.id === selected.id;
    const point = [row.lat, row.lon];
    bounds.extend(point);
    const marker = L.circleMarker(point, {radius: target ? 9 : 4, color: target ? "#83340d" : "#24584a",
      fillColor: target ? "#ffbd83" : "#cbe1cc", fillOpacity: 1, weight: 2})
      .addTo(map).bindTooltip(esc((ordered ? row.sequence + " · " : "") + row.addr +
        (row.house_reference ? " · " + houseReferenceNote(row) : row.point_basis === "road_intersection" ? t("（路口參考位置）", " (published intersection)") : row.point_basis === "house_number" ? t("（門牌參考位置）", " (house-number location)") : "")));
    if (target) selectedMarker = marker;
  }
  selectedMarker?.bringToFront();
  if (mapped.length) map.fitBounds(bounds, {padding: [18, 18], maxZoom: 16, animate: false});
  else element.hidden = true;
  let vehicleMarker, junctionMarker, drawn;
  const olderReports = L.layerGroup().addTo(map);
  return {
    junction(point, label) {
      junctionMarker = markPickupJunction(map, point, label);
    },
    street(geometry) {
      streetLine = L.geoJSON(geometry, {style: {color:"#275f46", weight:4, opacity:0.85}, interactive:false}).addTo(map);
      streetLine.bringToBack();
      timetableLine?.remove();
      element.hidden = false;
      map.invalidateSize();
      map.fitBounds(bounds.extend(streetLine.getBounds()), {padding:[18, 18], maxZoom:16, animate:false});
    },
    vehicle(fix, reports, keepCrossingVisible) {
      if (drawn !== reports) {
        drawn = reports;
        olderReports.clearLayers();
        for (const report of reports.slice(0, -1)) {
          L.circleMarker([report.lat, report.lon], {radius: 5, weight: 2, color: "#13627a", fillColor: "#bbe6ef", fillOpacity: 1})
            .addTo(olderReports).bindTooltip(esc(report.id + " · " + localTime(report.when)));
        }
      }
      if (!fix) {
        vehicleMarker?.remove();
        vehicleMarker = undefined;
        if (!mapped.length && !streetLine && !junctionMarker) element.hidden = true;
        return;
      }
      const point = [fix.lat, fix.lon];
      if (element.hidden) {
        element.hidden = false;
        map.invalidateSize();
        map.setView(point, 16, {animate:false});
      }
      if (keepCrossingVisible && selectedMarker && !map.getBounds().contains(point)) {
        map.fitBounds(L.latLngBounds([point, selectedMarker.getLatLng()]), {padding:[18,18], maxZoom:16, animate:false});
      }
      if (!vehicleMarker) vehicleMarker = L.marker(point, {icon: L.divIcon({
        className: "tracker-marker tracker-vehicle", iconSize: [30, 30], html: icon("truck"),
      })}).addTo(map);
      else vehicleMarker.setLatLng(point);
      vehicleMarker.bindTooltip(esc(fix.id + " · " + localTime(fix.when)));
    },
    close() { map.remove(); },
  };
}

export function stopMatches(row, selection) {
  const matchesTimeAndSequence = visit =>
    (!selection.seq || String(visit.sequence) === selection.seq) && (!selection.at || visit.time === selection.at);
  return row.id === selection.stop && (!selection.line || row.route_id === selection.line) &&
    (!selection.addr || row.addr === selection.addr) &&
    (matchesTimeAndSequence(row) || !!row.previous_visit && matchesTimeAndSequence(row.previous_visit) ||
      row.reviewed_source === "taoyuan-office" && Array.isArray(row.previous_visits) && row.previous_visits.some(matchesTimeAndSequence));
}

function stopAlerts(output, guide, area, snapshot, row, date, stream, days) {
  const tracker = trackerReminderControl(area.id, row, date, stream, days);
  if (!tracker) return;
  const overnight = row.time.startsWith("24:");
  const civilDate = overnight ? offsetDate(date, 1) : date;
  const visit = {area, row, kind: "stop", time: overnight ? "00" + row.time.slice(2) : row.time};
  const start = civilDate > offsetDate(today(), 6) ? offsetDate(civilDate, -6) : today();
  let week;
  const panel = reminderPanel(visit, civilDate, () => week ??= siteReminderWeek(guide, [{area, kind: "stop", snapshot}], start, visit));
  panel.tracked = true;
  output.innerHTML = tracker + '<p id="reminder-state" class="meta" role="status"></p>';
  const opensAt = reminderOpensAt(panel) * 1000;
  let open = false;
  function update() {
    if (open) return Infinity;
    if (opensAt > Date.now()) return opensAt - Date.now();
    output.querySelector("[data-push-window]")?.remove();
    output.insertAdjacentHTML("afterbegin", reminderControl(panel));
    bindReminders(output, new Map([[panel.id, panel]]));
    open = true;
    return Infinity;
  }
  if (update() < Infinity) output.insertAdjacentHTML("afterbegin", `<p class="meta" data-push-window>${reminderWindowNote(panel)}</p>`);
  return update;
}

export function showStopPreview(container, guide, area, selection) {
  if (selection.stop.startsWith("ministry-")) return showMinistryStop(container, guide, area, selection);
  let disposed = false, stopMap, stopLive, midnight, windowEndTimer, updateClock, selectedRow, cancelJunction;
  const {date, days} = selection;
  const locationName = esc(areaName(area));
  const back = `<a href="${esc(selection.backUrl || route("trucks", {area: area.id, district: selection.district, date, stream: selection.stream, days}))}">${t("返回垃圾車地圖", "Back to truck map")}</a>`;
  const official = district => {
    const operator = area.operator_services?.find(o => o.districts.includes(district));
    return `<a href="${url(operator?.url || area.tracker_url)}">${operator ? esc(t(operator.zh, operator.en)) : t("官方清運查詢", "Official collection lookup")} ↗</a>`;
  };
  container.onclick = null;
  container.innerHTML = `<section class="pickup-preview"><p>${back}</p><p role="status">${t("載入收運班次…", "Loading pickup…")}</p></section>`;
  const panel = container.firstElementChild;
  function resetLive() {
    cancelJunction?.();
    cancelJunction = undefined;
    stopLive?.();
    stopLive = undefined;
    clearTimeout(midnight);
    clearTimeout(windowEndTimer);
    updateClock = undefined;
    stopMap?.close?.();
    stopMap = undefined;
  }
  function unavailable(message, retry = false) {
    panel.innerHTML = `<p>${back}</p><h1>${t("收運班次", "Pickup preview")}</h1><p role="status">${message}</p><p>${[locationName, esc(selection.district), official(selection.district)].filter(Boolean).join(" · ")}</p>${retry ? `<button data-retry>${t("重試", "Retry")}</button>` : ""}`;
    if (retry) panel.querySelector("[data-retry]").onclick = load;
  }
  async function load() {
    if (!area.schedule_source) {
      unavailable(t("此地區可透過官方網站查詢收運班次。", "Look up this area’s pickups through the local service."));
      return;
    }
    let snapshot;
    try { snapshot = await loadPlaceSnapshot(area.schedule_source); }
    catch {
      if (!disposed) unavailable(t("無法載入站點班表。", "The stop timetable could not be loaded."), true);
      return;
    }
    if (disposed) return;
    selectedRow = snapshot.records.find(row => stopMatches(row, selection));
    if (!selectedRow) {
      unavailable(t("目前的班表找不到這個班次，請重新選擇站點。", "This visit is missing from the current timetable. Select the stop again."));
      return;
    }
    if (selectedRow.time_basis === "superseded") {
      panel.innerHTML = `<p>${back}</p><h1>${esc(selectedRow.addr)}</h1><p role="status">${t("鄉公所已更新班表，此站的駛離時間待確認。", "The township revised its timetable. The departure time for this stop is unconfirmed.")}</p><p><a href="${url(selectedRow.departure_source_url)}">${t("鄉公所駛離時間公告", "Township departure notice")}</a></p>`;
      return;
    }
    render(snapshot, selectedRow);
  }
  function render(snapshot, row) {
    resetLive();
    const calendar = guide.calendars[area.id];
    const notice = exception(districtCalendar(calendar, row.district), date) || exception(calendar, date);
    const reported = guide.daily_routes?.[area.id]?.reported_streams;
    const itemDays = (days || "").split(",").filter(Boolean).map(Number);
    const matches = (r, stream) => eligible(r, date, stream, itemDays, calendar, reported);
    const serviceDay = weekday(date);
    const choices = materials.filter(key => matches(row, key));
    const stream = selection.stream === "garbage" ? "general" : selection.stream || choices[0] || "";
    const estimateScope = scopedCityEstimate(area.city_estimate_scopes, row, date, stream);
    const pilot = (estimateScope || area.arrival_routes?.includes(row.route_id)) && !!area.arrivals_source;
    const scheduled = matches(row, stream);
    const chiayi = chiayiVisit(area, row, date, stream);
    const allStops = snapshot.records.filter(r => r.route_id === row.route_id && r.run === row.run && r.time_basis !== "superseded")
      .sort((a, b) => a.sequence - b.sequence || a.time.localeCompare(b.time));
    const tainan = tainanTrip(area, row, allStops, date);
    const ordered = row.route_order_known !== false;
    const tripStops = ordered ? (tainan?.stops || allStops) : [row];
    const timedVisit = tainan?.stops.find(r => r.id === row.id) || row;
    const shownStops = scheduled ? tripStops.filter(r => matches(r, stream)) : tripStops;
    const onlinePilot = date === today() && !notice && pilot && choices.includes(stream) &&
      (stream === "general" || stream === "recycling");
    const segment = row.visit_kind === "segment";
    const junction = junctionStreets(row, area.id);
    const street = scheduled && !notice && publishedStreetShape(snapshot, area, row, stream, date);
    const selectedLegend = row.house_reference ? t("橘色為參考門牌。", "Orange marks the reference house.") + " " + houseReferenceNote(row) :
      row.point_basis === "road_intersection" ? t("橘色為班表所列路口的參考位置，候車請依班表所列路側。", "Orange marks the published intersection. Follow the timetable for the pickup side of the street.") :
      row.point_basis === "house_number" ? t("橘色為門牌參考位置，候車請依班表所列路側。", "Orange marks the approximate house-number location. Follow the timetable address for the pickup side of the street.") :
      hasPoint(row) ? t("橘色為選取站點。", "Orange marks your stop.") :
        t("所選站點的座標待確認。", "The selected stop’s coordinates are unverified.");
    const pointLegend = [selectedLegend, shownStops.some(r => r !== row && r.house_reference)
      ? t("其他門牌圖釘請依站名所列路側候車。", "For other house-number pins, use the pickup side in the stop name.") : ""].filter(Boolean).join(" ");
    const linkTimetable = ordered && row.route_complete !== false && row.route_id !== area.chiayi_street_trip?.route_id;
    const mapLegend = [esc(pointLegend),
      linkTimetable && shownStops.some((r, i) => i > 0 && hasPoint(r) && hasPoint(shownStops[i - 1]))
        ? t("虛線示意班表站序。", "Dashed lines show scheduled stop order.") : "",
    ].filter(Boolean).join(" ");
    const routeHeading = shownStops.some(r => r.visit_kind === "segment") ? t("已公布的路線順序", "Published route sequence") :
      row.route_complete === false ? t("本頁收錄的站點", "Published stops in this preview") :
      scheduled ? t("本日班次站序", "Scheduled stop order for this date") : t("一般班表站序", "Regular timetable stop order");
    const routeLabel = row.responsibility ? row.route : [row.route, row.run].filter(Boolean).join(" · ");
    const schedule = windowOf(timedVisit.time, timedVisit.end_time);
    const material = stream === "general" ? "garbage" : stream;
    const correction = row.days_correction?.[material];
    const dayRecord = correction && date < (correction.published || correction.verified_from)
      ? correction.original_days : row.days?.[material];
    const conflictingDay = correction?.unconfirmed_days?.includes(serviceDay) && date >= correction.verified_from;
    const outsideSeason = row.service_months && !row.service_months.includes(Number(date.slice(5, 7)));
    const outsideYear = row.service_year && Number(date.slice(0, 4)) !== row.service_year;
    let available = "";
    if (!scheduled) {
      if (outsideYear) available = t(`此班表適用於 ${row.service_year} 年，所選年份待確認。`,
        `This timetable covers ${row.service_year}. Service in the selected year is unconfirmed.`);
      else if (conflictingDay) available = t("官方班表對這一天的記載不同，請向清潔隊確認。", "The published timetables differ on this weekday. Check with the cleaning team.");
      else if (outsideSeason) available = t("所選日期不在此班表適用季節。", "This date is outside this timetable’s operating season.");
      else if (dayRecord?.length && !dayRecord.includes(serviceDay)) available = t("此日期未排定此類收運。", "This collection type is outside its published schedule on this date.");
      else available = t("此日期的收運班次尚未確認。", "Service on this date is unconfirmed for this pickup.");
    }
    const qualifier = timetableQualifier(row);
    const title = notice ? t("收運異動", "Service change") : qualifier || (scheduled ? (segment ? t("預定行經", "Scheduled passage") :
      t("預定收運", "Scheduled pickup")) : t("班表所列時間", "Timetable window"));
    const timetable = `<div class="pickup-time"><span>${title}</span>${notice ? `<strong>${esc(local(notice.note))}</strong><a href="${url(notice.source_url)}">${t("官方公告", "Service notice")}</a>` :
      `<strong>${esc(schedule)}</strong>${scheduled && row.time_basis !== "departure" ? relativeClock(timedVisit.time, timedVisit.end_time, "schedule") : ""}${available ? `<small>${available}</small>` : ""}`}</div>`;
    const currentDate = today();
    const fleetLink = area.id === "new-taipei" && area.live && permitted(guide.live[area.live_source]) && /^\d{6}$/.test(row.route_id) &&
      scheduled && stream === "general" && !notice && currentDate === date ?
      `<a class="button" data-fleet-route href="${esc(route("trucks", {area:area.id, line:row.route_id, district:row.district, stream, date}))}">${t("查看路線 " + row.route_id + " 的車輛回報", "See vehicle reports for route " + row.route_id)}</a>` : "";
    const operatorStatus = scheduled && !notice ? (taoyuanStopPicker(area, row, stream, date, currentDate) ||
      keelungRouteStatus(area, row, stream, date, currentDate) || countyRoutePicker(area, row, stream, date, currentDate) ||
      hsinchuStopStatus(area, row, stream, date, currentDate) || tainanStopStatus(area, row, stream, date, currentDate)) : "";
    const options = choices.map(key => `<a class="button" href="${esc(pickupUrl(area.id, row, date, key, days))}" ${key === stream ? 'aria-current="true"' : ""}>${wasteLabel(key)}</a>`).join("");
    const sources = new Map([[snapshot.catalog, snapshot.title || t("站點班表", "Stop timetable")]]);
    if (chiayi?.street) sources.set(chiayi.trip.sources[1], t("國華街門牌位置", "House numbers along Guohua Street"));
    else if (chiayi) sources.set(chiayi.stop.source_url, t("市府路段門牌資料", "City house numbers on this street"));
    if (row.point_source_url) sources.set(row.point_source_url, row.point_basis === "road_intersection"
      ? t("國土測繪中心路口坐標", "National Land Surveying and Mapping Center intersection coordinates") : row.point_basis === "operator_stop"
      ? t("市府清運點地圖", "City pickup point map") : t("政府門牌坐標", "Official house-number coordinates"));
    if (row.timetable_source_url) sources.set(row.timetable_source_url, t("新竹市環保局清運班表", "Hsinchu EPB pickup timetable"));
    if (row.local_timetable_url) sources.set(row.local_timetable_url, t("鄉公所分路線、星期及地標班表", "Township timetable by route, weekday and landmark"));
    if (row.departure_source_url) sources.set(row.departure_source_url, t("鄉公所駛離時間公告", "Township departure notice"));
    if (row.window_source_url) sources.set(row.window_source_url, t("清潔隊收運時段", "Local collection team’s pickup window"));
    if (row.window_dataset_url) sources.set(row.window_dataset_url, t("縣府收運開放資料", "County open timetable data"));
    const nationalStop = ministryStopCard(area.ministry_stop_card_ids?.[row.id]);
    if (nationalStop) sources.set(nationalStop, t("環境部本站各類垃圾每週收運時間", "Ministry timetable for this stop by weekday and material"));
    if (row.source_url) sources.set(row.source_url, t("官方路線班表", "Official route timetable"));
    if (tainan) {
      sources.set(tainan.source_url, t("官方班次與車輛表", "Official trip and vehicle assignment"));
      for (const evidence of tainan.sources || []) sources.set(evidence, t("市府停靠時間表", "City stop timetable"));
    }
    for (const correction of Object.values(row.days_correction || {}))
      sources.set(correction.source_url, t("收運日依據", "Verified service days"));
    const links = [...sources].filter(([href]) => href).map(([href, label]) => `<a href="${url(href)}">${esc(label)}</a>`);
    const list = shownStops.map(r => `<li data-visit-id="${esc(r.id)}" value="${esc(r.sequence)}"${r.id === row.id ? ' aria-current="step"' : ""}><a href="${esc(pickupUrl(area.id, r, date, stream, days))}"><time>${esc(windowOf(r.time, r.end_time))}</time> ${esc(r.addr)}</a></li>`).join("");
    const sequenceLabel = segment ? t(`第 ${row.sequence} 個路段`, `Segment ${row.sequence}`) : t(`第 ${row.sequence} 站`, `Stop ${row.sequence}`);
    panel.innerHTML = `<div class="pickup-nav">${back}<button data-copy-pickup>${t("複製班次連結", "Copy pickup link")}</button></div><div data-share-feedback role="status"></div><header><span class="eyebrow">${[locationName, esc(row.district), row.time_basis === "earliest" && esc(row.village)].filter(Boolean).join(" · ")}</span><h1>${esc(row.addr)}</h1><p>${esc(routeLabel)}${ordered ? " · " + esc(sequenceLabel) : ""}</p></header>
      <div class="pickup-layout"><div class="pickup-info">
      <div class="pickup-filters"><label>${t("收運日期（臺灣時間）", "Service date (Taiwan time)")}<input data-preview-date type="date" value="${esc(date)}"></label><span>${shortWeekday(serviceDay)}</span></div>
      ${options || stream ? `<div class="pickup-materials" aria-label="${t("收運類型", "Collection type")}">${options}${stream && !choices.includes(stream) ? wasteLabel(stream) : ""}</div>` : ""}
      ${timetable}${segment ? `<p class="meta">${t("班表僅列行經這段路線的時間，各地點的抵達時間待確認。", "The published time applies to the whole segment. Arrival times at individual landmarks are unconfirmed.")}</p>` : ""}<p data-preview-elapsed class="meta" hidden></p><div data-preview-live role="status"></div>
      <div class="stop-alerts"></div>
      ${operatorStatus}${fleetLink}
      ${date === currentDate && !notice && !(["kinmen", "lienchiang", "yunlin"].includes(area.id) && operatorStatus) ? pickupTrackerLinks(guide, area, row.district, undefined,
        scheduled ? cleanbusRouteStatus(area, row, stream, date, currentDate) : "") : ""}
      </div><section>${ordered ? `<h2>${routeHeading}</h2>` : ""}
      <div class="map pickup-map" aria-label="${t("路線站點與選取站點", "Route stops and selected stop")}"></div>
      <p class="meta" data-map-legend>${shownStops.some(hasPoint) ? mapLegend :
        segment ? t("此班表未提供路段座標。", "The timetable does not supply segment coordinates.") :
        t("此班表未提供站點座標。", "The timetable does not supply stop coordinates.")}</p>
      ${junction ? junctionControl() : ""}
      <details data-recent-positions hidden><summary>${t("最近回報的車輛位置", "Recently reported truck positions")}</summary><ol></ol></details>
      ${row.house_reference ? `<a href="${url(walkingDirections(row, area.name_zh))}">${t("依班表地點查詢步行路線", "Walking directions to the printed location")} ↗</a>` : ""}
      ${ordered ? `<ol class="pickup-order">${list}</ol>` : ""}</section></div><p class="source-line">${[...links, official(row.district)].join(" · ")}</p>`;
    panel.querySelector("[data-preview-date]").onchange = e => {
      if (e.target.validity.valid && e.target.value) location.hash = pickupUrl(area.id, row, e.target.value, stream, days);
    };
    bindPickupShare(panel, pickupUrl(area.id, row, date, stream, days));
    const updateAlerts = scheduled && !notice ?
      stopAlerts(panel.querySelector(".stop-alerts"), guide, area, snapshot, row, date, stream, itemDays) : null;
    const live = panel.querySelector("[data-preview-live]");
    stopMap = mapRoute(panel.querySelector(".pickup-map"), shownStops, row, ordered, !!(chiayi || street || junction), linkTimetable);
    if (junction) cancelJunction = bindJunctionLookup(panel, area, row, junction, (point, label) => stopMap.junction?.(point, label));
    if (street && stopMap.street) {
      const owner = stopMap;
      loadPlaceSnapshot(street.asset).then(asset => {
        if (disposed || stopMap !== owner) return;
        const geometry = publishedStreetGeometry(street, asset);
        if (!geometry) return;
        owner.street(geometry);
        panel.querySelector("[data-map-legend]").innerHTML = esc(pointLegend) + " " +
          t("實線為清運單位公布的行駛路線。", "The solid line shows the operator’s published street route.") +
          ' <a href="' + url(street.source_url) + '">' + esc(street.attribution) + '</a> · <a href="' +
          url(street.license_url) + '">' + t("授權條款", "Reuse terms") + '</a>';
      }).catch(() => {}); // Keep the timetable when this optional geometry is unavailable offline.
    }
    const elapsed = panel.querySelector("[data-preview-elapsed]");
    const midnightTaipei = Date.parse(date + "T00:00:00+08:00");
    updateClock = () => {
      clearTimeout(windowEndTimer);
      if (disposed || document.hidden || !scheduled || notice) return;
      const now = Date.now(), currentMinute = Math.floor((now - midnightTaipei) / 60000);
      elapsed.hidden = true;
      let ticking = false;
      for (const element of panel.querySelectorAll("[data-relative-window]")) {
        const {start, end, relativeWindow: kind} = element.dataset;
        const message = relativeWindow(start, end, currentMinute, kind !== "schedule");
        element.hidden = !message;
        element.textContent = message;
        ticking ||= !element.hidden;
        if (kind === "schedule" && currentMinute > timetableMinute(end)) {
          elapsed.hidden = false;
          elapsed.textContent = segment ? t("已過班表時間，實際行經情況待確認。", "The scheduled time has passed. Actual passage is unconfirmed.") :
            t("已過班表時間，實際抵達情況待確認。", "The scheduled time has passed. Actual arrival is unconfirmed.");
        }
      }
      const delay = Math.min(ticking ? 60000 - now % 60000 + 20 : Infinity, updateAlerts?.() ?? Infinity);
      if (delay <= 86400000) windowEndTimer = setTimeout(updateClock, delay);
    };
    const offline = t("目前離線，顯示已載入的班表。", "Offline. Showing the downloaded timetable.");
    const noPosition = t("這個班次目前沒有已確認的即時位置。", "No verified live position for this pickup.");
    const orderedRows = new Map([...panel.querySelectorAll("[data-visit-id]")].map(li => [li.dataset.visitId, li]));
    const reportsPanel = panel.querySelector("[data-recent-positions]");
    const cadence = area.route_relay?.min_interval_seconds ?? guide.live[area.live_source]?.min_interval_seconds;
    const noReports = [];
    let observedRow, history = noReports, displayed = noReports;
    function refresh(info) {
      if (disposed) return;
      const {estimate, vehicle, progress, prediction, addressDistance, nearStreet, previousStop} = info || {};
      // The relay's last report can expire while its scheduled refresh is in flight.
      // Hide expired positions during the request and join only a consecutive new fix.
      if (!history.length && vehicle && info.previousVehicle) history = recentPositions(history, info.previousVehicle, cadence);
      if (vehicle || info?.status !== "loading") history = recentPositions(history, vehicle, cadence);
      const reports = vehicle ? history : noReports;
      if (reports !== displayed) {
        displayed = reports;
        reportsPanel.hidden = reports.length < 2;
        reportsPanel.querySelector("ol").innerHTML = reports.length < 2 ? "" : reports.map(fix =>
          `<li><time>${esc(localTime(fix.when))}</time> · ${esc(fix.address || [fix.lat.toFixed(5), fix.lon.toFixed(5)].join(", "))}</li>`).join("");
      }
      stopMap.vehicle?.(vehicle, reports, chiayi?.street);
      const current = vehicle && progress ? orderedRows.get(progress.stopId) : null;
      if (observedRow !== current) {
        observedRow?.querySelector("[data-observed-stop]")?.remove();
        observedRow = current;
        if (current) {
          const label = document.createElement("span");
          label.dataset.observedStop = "";
          label.textContent = t("車輛最近定位於此站附近", "Truck last observed near this stop");
          current.append(label);
        }
      }
      const cityTime = estimate ? `<div class="pickup-time city-estimate"><span>${t("市府預估抵達", "City arrival estimate")}</span><strong>${esc(windowOf(estimate.start, estimate.end))}</strong>${relativeClock(estimate.start, estimate.end, "city")}<small>${t("擷取時間", "Retrieved")} ${esc(localTime(estimate.received))} · <a href="${url(guide.live[area.arrivals_source]?.catalog)}">${t("市府預估資料", "City estimate source")}</a></small><small>${t("市府資料未附預估發布時間或班次日期。", "The city omits the prediction issue time and service date.")}</small></div>` : "";
      const gpsTime = vehicle ? `<p>${icon("truck")} ${esc(vehicle.id)} · ${t("觀測時間", "GPS observation")} ${esc(localTime(vehicle.when))} · <a href="${url(guide.live[area.live_source || area.fallback_live_source]?.catalog)}">${t("市府車輛位置", "City GPS source")}</a></p>` : "";
      const predicted = prediction ? `<div class="pickup-time app-estimate"><span>${t("本站預估抵達", "App-estimated arrival")}</span><strong>${esc(windowOf(prediction.start, prediction.end))}</strong>${relativeClock(prediction.start, prediction.end, "prediction")}<small>${t("依據車輛定位時間", "Based on GPS observation at")} ${esc(localTime(prediction.observed))}</small></div>` : "";
      const crossing = {street:t("最近定位在國華街。", "The last GPS report was on Guohua Street."),
        north:t("最近定位在所選路口以北。", "The last GPS report was north of your crossing."),
        south:t("最近定位在所選路口以南。", "The last GPS report was south of your crossing."),
        near:t("最近定位在所選路口附近。", "The last GPS report was near your crossing.")}[info?.crossingPosition];
      const position = crossing ? `<p>${crossing}${info.southbound ? " " + t("最近兩次定位顯示垃圾車沿國華街向南移動。",
        "The two latest GPS reports show the truck moving south along Guohua Street.") : ""}</p>` : previousStop ? `<p>${t(`市府先前曾回報這輛車位於「${esc(previousStop)}」附近。`,
        `The city previously reported this truck near ${esc(previousStop)}.`)}</p>` : nearStreet ? `<p>${t(`垃圾車最近回報的位置在 ${esc(nearStreet)} 附近。`,
        `The garbage truck was last reported near ${esc(nearStreet)}.`)}</p>` : Number.isFinite(addressDistance) ? `<p>${t(
        `此班表所列車輛最近一次定位距門牌位置約 ${addressDistance} 公尺。`,
        `The scheduled truck was last observed about ${addressDistance} m from the listed house number.`)}</p>` : progress ? `<p>${progress.passed ? t("最近位置已在所選站點之後。", "The most recent position is beyond this stop.") :
        progress.remaining ? t(`依站序尚有 ${Number(progress.remaining)} 站`, `${Number(progress.remaining)} ${progress.remaining === 1 ? "stop" : "stops"} remaining by route order`) :
        t("最近位置在所選站點附近。", "Last observed near your stop.")}</p>` : "";
      const messages = {
        loading: t("查詢市府資料中…", "Checking city reports…"),
        offline, paused: t("即時更新已暫停。", "Live updates paused."),
        failed: t("目前無法讀取市府回報。", "City reports are temporarily unavailable."),
        unassigned: t("市府最新資料沒有列出此班次的車輛，可參考上方班表。", "The latest city report has no vehicle assignment for this pickup. See the timetable above."),
        ambiguous: t("市府回報無法確認是哪一班車。", "The city reports could match multiple visits."),
      };
      const text = !navigator.onLine ? offline : notice || date !== today() ? "" :
        messages[info?.status] || (gpsTime ? "" : noPosition);
      live.innerHTML = cityTime + predicted + gpsTime + position + (text ? `<p class="meta">${text}</p>` : "");
      updateClock();
    }
    refresh();
    if (onlinePilot) stopLive = watchGushanVisit({stop: row, routeStops: allStops, date, stream,
      allowedRoutes: [...new Set([...(area.arrival_routes || []), ...(area.city_estimate_scopes || []).map(s => s.route)])],
      cityRoutes: [...new Set([...(area.arrival_routes || []), ...(area.city_estimate_scopes || []).map(s => s.source_route)])],
      allowedStreams: estimateScope ? [estimateScope.stream] : area.arrival_streams?.[row.route_id], estimateScope,
      gps: guide.live[area.live_source], arrivals: guide.live[area.arrivals_source]}, refresh);
    else if (chiayi && date === today() && scheduled && !notice)
      stopLive = watchChiayiVisit(chiayi, guide.live[area.live_source], refresh);
    else if (area.id === "taichung" && date === today() && scheduled && !notice) {
      const visit = taichungVisit(row, snapshot.records, date, stream);
      if (visit) stopLive = watchTaichungVisit(visit, guide.live[area.live_source], refresh);
    }
    else if (tainan && date === today() && scheduled && stream === "general" && !notice) {
      stopLive = watchTainanVisit({trip: tainan, gps: guide.live[area.live_source], stop: row, date, stream}, refresh);
    }
    else if (area.id === "new-taipei" && area.route_relay?.routes?.includes(row.route_id) &&
      date === today() && scheduled && stream === "general" && !notice) {
      stopLive = watchNewTaipeiVisit({config: area.route_relay, date, stop: row, allStops, routeStops: shownStops, stream}, refresh);
    }
    // Reevaluate eligibility when Taiwan's service day changes in an open tab.
    const now = Date.now(), taiwanDay = Math.floor((now + 8 * 3600000) / 86400000);
    midnight = setTimeout(() => { if (!disposed) render(snapshot, row); }, (taiwanDay + 1) * 86400000 - 8 * 3600000 - now + 50);
  }
  function connectivity() { if (selectedRow && !disposed) void load(); }
  const clockVisibility = () => updateClock?.();
  document.addEventListener("visibilitychange", clockVisibility);
  window.addEventListener("offline", connectivity);
  window.addEventListener("online", connectivity);
  void load();
  return () => {
    disposed = true;
    resetLive();
    document.removeEventListener("visibilitychange", clockVisibility);
    window.removeEventListener("offline", connectivity);
    window.removeEventListener("online", connectivity);
  };
}
