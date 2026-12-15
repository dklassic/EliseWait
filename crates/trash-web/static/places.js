import { trackerReminderControl } from "./tracker-alerts.js";
import { materialOrder, wasteText, wasteLabel } from "./waste-types.js";
import {
  $,
  state,
  t,
  local,
  areaName,
  esc,
  readRoute,
  route,
  url,
  icon,
  today,
  offsetDate,
  shortWeekday,
  exception,
} from "./common.js";
import { sourceDates } from "./provenance.js";
import * as gps from "./gps.js";
import { districtCalendar } from "./collection-days.js";
import { trackedLayer } from "./truck-map.js";
import { distance, eligible, houseReferenceNote, loadPlaceSnapshot, mappedStopSegments, nearestScheduledWindow, pickupUrl, readSavedStops, setStopSaved, trackPickupLink, timetableQualifier, walkingDirections } from "./stop-schedules.js";
import { bindRouteDirectory } from "./route-directory.js";
import { pickupServices } from "./pickup-services.js";
import { canReadNewTaipeiRoute, reportedOnNewTaipeiLine, sameReviewedNewTaipeiRun } from "./new-taipei-live.js";
import { chiayiTrips, chiayiVisit } from "./chiayi-live.js";
import { scopedCityEstimate } from "./gushan-live.js";
import { tainanAssignments } from "./tainan-live.js";
import { districtsForArea } from "./location-boundaries.js";
import { clothingBinListRow, clothingBinMarkers } from "./clothing-bins.js";

let generation = 0,
  map,
  layer,
  clockTimer,
  active,
  geo = null;
function stopPlaces() {
  generation++;
  active?.mapLayout?.disconnect();
  active = null;
  gps.pause();
  clearInterval(clockTimer);
  if (map) {
    map.remove();
    map = null;
    layer = null;
  }
}
function coordinates(r) {
  return Number.isFinite(r.lat) && Number.isFinite(r.lon);
}
function taiwanTime() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}
function link({area, guide, isClothing, isBins}) {
  if (isClothing) {
    const label = area.clothing_bins_url ? t("地方政府舊衣回收資訊", "Local clothing recycling information")
      : t("環境部資源回收地圖", "Ministry of Environment recycling map");
    return `<a class="button" href="${url(area.clothing_bins_url || guide.clothing_bins.source_url)}">${label} ↗</a>`;
  }
  const label = isBins ? t("當地清運服務", "Local waste service") : t("官方垃圾車查詢", "Official tracker");
  return `<a class="button" href="${url(area.tracker_url)}">${label} ↗</a>`;
}
const names = {
  stops: ["收運站點", "Collection stops"],
  facilities: ["限時收受點", "Timed household drop-offs"],
  city_bin: ["市管行人垃圾桶", "City-managed litter bin"],
  venue_bin: ["場館行人垃圾桶", "Venue-managed litter bin"],
};
function panelShell(p) {
  const { area, isBins } = p;
  const placePanel = `<section class="panel" id="place-panel"><p role="status">${t("載入資料中…", "Loading places…")}</p></section>`;
  if (p.isClothing)
    return (area.id === "taipei" ? `<p class="place-guidance">${t("請投入已洗淨、乾燥且仍可穿著的外衣褲。", "Drop off clean, dry outer clothing that can still be worn.")}</p>` : "") + placePanel;
  if (isBins)
    return `<p class="place-guidance">${t("行人垃圾桶限收隨身垃圾。家戶垃圾請交垃圾車或限時收受點。", "Street litter only. Take household waste to a truck or timed drop-off.")}</p>${placePanel}`;
  const hasStopPoints = area.schedule && p.guide.nearby_bounds?.[area.schedule_source]?.length !== 0;
  const hasMap = hasStopPoints || area.live || p.mode === "facilities";
  const title = p.routeId ? t(`路線 ${p.routeId} 垃圾車`, `Truck route ${p.routeId}`) : hasMap ? t("垃圾車地圖", "Truck map") : t("垃圾車查詢", "Truck tracker");
  return `<div id="place-controls"></div><div class="tracker-heading"><div><h2 id="map-title">${esc(title)}</h2>${p.routeId ? `<a data-all-truck-routes href="${esc(route("trucks", {area:area.id, district:"", date:p.date, stream:p.stream}))}">${t("查看全市路線", "See all city routes")}</a>` : ""}</div>
      <div class="actions"><button id="show-list" hidden></button>${hasMap ? `<button id="map-locate">${icon("locate")} ${t("我的位置", "My location")}</button>` : ""}</div></div>
      <div class="place-workspace"><div class="place-map-pane">
      <section class="tracker-frame" aria-label="${title}">
        <div id="live-box" class="tracker-status"></div>
        ${
          hasMap
            ? `<div id="place-map" class="map truck-map" aria-label="${esc(areaName(area))} · ${esc(title)}"></div>
        <div class="tracker-key"><div class="map-legend">
          ${area.live ? `<span><i class="vehicle-key">${icon("truck")}</i>${t("最近回報", "Recent GPS")}</span>` : ""}
          ${hasStopPoints ? `<span><i class="stop-key"></i><span id="stop-key-label">${t("預定站點", "Scheduled stop")}</span></span>` : ""}
        </div></div>`
            : ""
        }
      </section><section id="route-info"></section><p class="meta" id="map-feedback" role="status"></p>
      </div>${placePanel}</div><div id="vehicle-reports"></div><div id="pickup-services">${pickupServices(p.guide, area, p.district)}</div>`;
}
function observationTime(row) {
  return new Intl.DateTimeFormat(state.lang, {
    timeZone: "Asia/Taipei",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(row.when);
}
function vehicleRouteLabel(p, line) {
  if (p.area.id !== "new-taipei" || p.line === line || !/^\d{6}$/.test(line)) return wasteText(line || "—");
  const href = route("trucks", {area:p.area.id, district:"", line, date:today(), stream:"general"});
  return `<a data-vehicle-route href="${esc(href)}">${esc(line)}</a>`;
}
function routeFleetStatus(p) {
  if (p.routeId && !p.line) return "unavailable";
  if (p.feed && !p.allDates && p.date !== today()) return "different_day";
  if (!p.line) return "";
  if (p.stream && !["general","garbage"].includes(p.stream)) return "different_material";
  return "";
}
function watchPlaceFleet(p) {
  const feed = routeFleetStatus(p) ? null : p.feed;
  gps.attach(feed, info => {
    if (active === p) {
      p.live = info;
      drawLive();
    }
  });
}
function drawLive(refit = false) {
  const p = active;
  if (!p || p.isBins) return;
  if (p.mode === "facilities") {
    $("live-box").hidden = true;
    return;
  }
  const scopedStatus = routeFleetStatus(p);
  const info = scopedStatus ? {status:scopedStatus} : p.live ?? { status: "unavailable" },
    rows = info.rows || [],
    now = Date.now();
  const fresh = (row) =>
    gps.freshObservation(row, p.feed?.min_interval_seconds || 600, now);
  const query = p.liveQuery.trim().toLowerCase();
  const matching = rows.filter(
    (r) => (!p.line || reportedOnNewTaipeiLine(r, p.line, p.date)) && (!query ||
      [r.id, r.route, r.address].join(" ").toLowerCase().includes(query)),
  );
  p.liveMarkers = matching.filter(fresh);
  const labels = {
    loading: t("正在讀取市府 GPS…", "Requesting municipal GPS…"),
    offline: t("裝置離線", "Device offline"),
    paused: t("已暫停更新", "Updates paused"),
    failed: t("暫時無法讀取即時車況", "Live feed temporarily unavailable"),
    unavailable: t("本站無即時位置", "Live positions unavailable here"),
    different_material: t("此路線的車輛回報僅適用一般垃圾。", "Vehicle reports on this line apply to general garbage."),
    different_day: t("即時位置適用於今天的收運。", "Live positions are available for today’s service."),
    ok: !rows.length
      ? t("目前無回報車輛", "No reporting vehicles")
      : !matching.length
        ? t("沒有符合的車輛", "No matching vehicles")
        : p.liveMarkers.length
          ? t(
              `最近回報 ${p.liveMarkers.length} 輛`,
              `${p.liveMarkers.length} recent GPS reports`,
            )
          : t("僅有歷史回報", "Only stale GPS reports"),
  };
  $("live-box").innerHTML =
    `<span role="status" class="tracker-signal ${info.status === "ok" && p.liveMarkers.length ? "reporting" : ""}"><i></i>${esc(labels[info.status])}</span>${link(p)}`;
  const reports = $("vehicle-reports");
  if (rows.length) {
    if (!$("vehicle-list-details")) {
      reports.innerHTML = `<label class="tracker-search">${icon("search")}<input id="live-filter" type="search" aria-label="${t("車號、地址或路線", "Plate, address or route")}" placeholder="${t("搜尋車號、地址或路線", "Find a plate, address or route")}"></label>
       <details class="tracker-details" id="vehicle-list-details"><summary><span>${t("車輛回報清單", "Vehicle reports")}</span><small id="vehicle-count"></small></summary><div class="details-body"><div id="live-list"></div><p class="source-line"><a href="${url(p.feed.catalog)}">${t("市府 GPS 資料", "Municipal GPS feed")}</a>${sourceDates(p.feed.catalog)}</p></div></details>`;
      if (p.showVehicles) $("vehicle-list-details").open = true;
      p.showVehicles = false;
      $("live-filter").value = p.liveQuery;
      $("live-filter").oninput = (e) => {
        p.liveQuery = e.target.value;
        p.liveLimit = 25;
        drawLive(true);
      };
    }
    $("vehicle-count").textContent = matching.length;
    const page = matching.slice(0, p.liveLimit);
    $("live-list").innerHTML =
      page
        .map(
          (r) =>
            `<div class="place-row"><div><strong>${esc(r.id)}</strong> · ${vehicleRouteLabel(p, r.route)}<p>${esc(r.address)}</p><small>${esc(observationTime(r))} · ${fresh(r) ? t("最近回報", "Recent GPS fix") : t("歷史位置", "Stale GPS fix")}</small></div>${fresh(r) ? `<button data-gps="${esc(r.id)}">${t("地圖", "Map")}</button>` : ""}</div>`,
        )
        .join("") +
      (matching.length > page.length
        ? `<button id="more-trucks">${t("更多車輛", "More vehicles")}</button>`
        : "");
    if ($("more-trucks"))
      $("more-trucks").onclick = () => {
        p.liveLimit += 25;
        drawLive();
      };
  } else reports.replaceChildren();
  if (p.vehicles) {
    p.vehicles.update(p.liveMarkers);
    if (p.restoreVehicle && p.liveMarkers.some(r => r.id === p.restoreVehicle)) {
      p.vehicles.open(p.restoreVehicle);
      p.restoreVehicle = null;
    }
    if (
      p.liveMarkers.length &&
      (refit || (!p.didFitVehicles && !p.userMoved))
    ) {
      p.vehicles.fit();
      p.didFitVehicles = true;
    }
  }
}

// Search text, device position and map selection are local to this screen.
// Transfer them on a language change without publishing them in shared URLs.
export function placeSession() {
  if (!active) return;
  const {q, mode, allDates, onlySaved, kind, page, focus, liveQuery, liveLimit, userMoved} = active;
  return {
    filters: {q, mode, allDates, onlySaved, kind, page, focus, liveQuery, liveLimit, userMoved},
    center: map?.getCenter(), zoom: map?.getZoom(), scroll: window.scrollY,
    selected: active.stops?.selected(), vehicle: active.vehicles?.selected(),
    bin: active.clothingMarkers?.selected() ?? layer?.getLayers().find(m => m.isPopupOpen())?.options.binId,
    advanced: $("place-filters")?.open, list: $("stop-list-details")?.open,
    vehicles: $("vehicle-list-details")?.open,
    visits: expandedVisits(),
  };
}

function expandedVisits() {
  return new Set([...document.querySelectorAll("#listing .visit-options[open]")].map(el => el.dataset.visitId));
}

async function showPlaces(guide, area, itemName, draft) {
  const id = ++generation,
    isClothing = state.view === "clothing-bins",
    isBins = isClothing || state.view === "bins";
  const cal = guide.calendars[area.id];
  const feed = guide.live[area.live_source || area.fallback_live_source];
  const p = {
    area,
    isBins,
    isClothing,
    feed,
    cal,
    allDates: false,
    reportedStreams: guide.daily_routes?.[area.id]?.reported_streams,
    mode: isBins ? "bins" : state.mode === "facilities" && area.facilities_source ? "facilities" : "stops",
    q: isClothing ? state.query : "",
    district: state.district,
    village: isClothing ? "" : state.village,
    date: state.date || today(),
    stream: state.stream,
    days: state.days.split(",").filter(Boolean).map(Number),
    onlySaved: false,
    focus: isBins ? geo : null,
    limit: 20,
    page: 0,
    list: [],
    snap: null,
    routeId: !isBins && state.mode !== "facilities" ? state.line : "",
    line: !isBins && state.mode !== "facilities" && area.id === "new-taipei" && /^\d{6}$/.test(state.line) ? state.line : "",
    liveQuery: "",
    liveLimit: 25,
    liveMarkers: [],
    guide, itemName, draft,
    ...draft?.filters,
    restoreVehicle: draft?.vehicle, showVehicles: draft?.vehicles,
  };
  active = p;
  $("places").innerHTML = panelShell(p);
  if (!isBins) {
    bindRouteDirectory($("pickup-services"), p);
    if ($("place-map")) {
      initMap(p);
      $("map-locate").onclick = () => locate(p);
    }
    watchPlaceFleet(p);
    clockTimer = setInterval(() => {
      if (!document.hidden && active === p) {
        drawLive();
        if (p.snap && p.mode === "stops") updateList(false);
      }
    }, 60_000);
  }
  $("places").onclick = (e) => clickPlace(e, p);
  if (isClothing && !area.clothing_bins_source) {
    const guidance = t("本站尚未收錄此地區的舊衣回收箱。可透過官方資訊查詢收受地點。", "We haven’t added clothing bins for this area yet. Check the official recycling service for local options.");
    $("place-panel").innerHTML = `<p>${esc(guidance)}</p>${link(p)}`;
    return;
  }
  if (!isClothing && (isBins ? !area.bins : !area.schedule)) {
    $("place-panel").innerHTML = isBins
      ? `<p>${t("當地垃圾桶清冊待確認。", "Local bin inventory unverified.")}</p>${link(p)}`
      : `<p class="meta">${t("當地站點班表待確認。", "Local stop timetable unverified.")}</p>`;
    return;
  }
  await loadMode(p, id);
}
function syncPlaceFilters(p) {
  state.district = p.district;
  state.village = p.village;
  const params = Object.fromEntries(readRoute().params);
  if (!p.isBins) {
    const filters = {date: p.date, stream: p.stream, days: p.days.join(","), item: state.item, condition: state.condition};
    Object.assign(state, filters);
    Object.assign(params, filters);
  }
  if (p.isClothing) {
    state.query = p.q;
    params.query = p.q;
  }
  history.replaceState(null, "", route(state.view, {...params, district: p.district, village: p.village}));
  $("places").dispatchEvent(new Event("place-filters-changed"));
}
async function loadMode(p, id = generation) {
  const source =
    p.isClothing ? p.area.clothing_bins_source : p.mode === "facilities"
      ? p.area.facilities_source
      : p.isBins
        ? p.area.bins_source
        : p.area.schedule_source;
  const attempt = Symbol();
  p.attempt = attempt;
  try {
    const snap = await loadPlaceSnapshot(source);
    if (id !== generation || p.attempt !== attempt) return;
    p.snap = snap;
    p.lastNote = undefined;
    p.hasHouseOffsets = snap.records.some(row => row.house_reference);
    p.page = p.draft?.filters.page ?? 0;
    clearRoute(p);
    if (p.isBins && map) {
      map.remove();
      map = null;
    }
    const citywide = p.mode === "stops" && snap.records.length && !snap.records.some(r => r.district);
    if (citywide) { p.district = ""; p.village = ""; }
    const someDistrictsMissing = p.mode === "stops" && !citywide && snap.records.some(r => !r.district);
    const partialSchedule = p.area.schedule_partial || p.area.schedule_districts?.length;
    const operatorDistricts = p.mode === "stops" && partialSchedule && snap.records.some(r => r.district)
      ? (p.cal?.district || []).map(entry => entry.name) : [];
    const districts = [...new Set([...snap.records.map(r => r.district), ...operatorDistricts, p.district])]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "zh-TW"));
    const opts = (value, label, current) =>
      `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(label)}</option>`;
    const englishDistricts = districtsForArea(p.area.id);
    const districtLabel = d => p.isClothing && state.lang === "en" ? englishDistricts[d] || d : d;
    const showBinMap = p.isBins && (!p.isClothing || snap.records.some(coordinates));
    const otherSources = (snap.source_urls || []).filter(source => source.url !== snap.catalog && source.url !== snap.license_url)
      .map(source => `<a href="${url(source.url)}">${esc(source.title)}</a>`);
    const searchLabel = p.isClothing ? t("地址、地標、設置單位或許可證號", "Address, landmark, operator or permit")
      : p.isBins || p.mode === "facilities" ? t("地址", "Address") : t("地址或路線", "Address or route");
    $("place-panel").innerHTML =
      `<div id="place-tools">
        <div class="filters place-search">
          <label>${searchLabel}<input id="place-query" type="search" value="${esc(p.q)}"></label>
          ${p.mode === "stops" ? `<label>${t("收運日期", "Collection date")}<input id="date" type="date" required value="${esc(p.date)}" ${p.allDates ? "disabled" : ""} aria-describedby="date-error"></label>` : ""}
          ${showBinMap ? `<button id="locate">${icon("locate")} ${t("我的位置", "Use my location")}</button>` : ""}
        </div>
        <p id="date-error" role="status"></p>
        <div class="place-options">
          <details id="place-filters" ${p.draft?.advanced ? "open" : ""}><summary>${t("篩選", "Filters")} <span id="filter-count"></span></summary>
            <div class="filters">
            <label>${t("行政區", "District")}<select id="district">${opts("", t("全部行政區", "All districts"), p.district)}${districts.map((d) => opts(d, districtLabel(d), p.district)).join("")}</select></label>
            ${p.mode === "stops" ? `<fieldset id="stream" class="material-filter"><legend>${t("收運類型", "Material")}</legend>${["", "general", "recycling", "food"].map(key =>
              `<label><input type="radio" name="pickup-stream" value="${key}"${key === (p.stream || "") ? " checked" : ""}>${key ? wasteLabel(key) : t("全部類型", "All streams")}</label>`).join("")}</fieldset>` : ""}
            ${p.mode === "stops" && p.reportedStreams ? `<button id="all-stop-dates" aria-pressed="${p.allDates}">${t("不限日期", "All dates")}</button>` : ""}
            ${p.isBins && !p.isClothing ? `<label>${t("管理單位", "Inventory")}<select id="bin-kind">${opts("", t("全部", "Both inventories"), p.kind)}${["city_bin", "venue_bin"].map((k) => opts(k, t(...names[k]), p.kind)).join("")}</select></label>` : ""}
            ${p.mode === "stops" ? `<button id="saved" aria-pressed="${p.onlySaved}">${icon("star")} ${t("已儲存站點", "Saved stops")}</button>` : ""}
            </div>
          </details>
          ${showBinMap ? `<button id="show-bin-list">${t("清單", "List")}</button>` : ""}
        </div>
        <div id="service-note"></div>
      </div>
        ${p.isBins ? "" : `<h2 class="visually-hidden">${t(...names[p.mode])}</h2>`}
        ${snap.coverage ? `<p class="coverage">${esc(local(snap.coverage))}</p>` : ""}
        ${someDistrictsMissing ? `<p class="meta" data-missing-district>${t("部分班次未列行政區；選擇「全部行政區」可查詢所有地址。", "Some visits have no confirmed district. Choose All districts to search every address.")}</p>` : ""}
        ${showBinMap ? `<div class="place-workspace"><div class="place-map-pane"><p class="meta" id="geo-status" role="status"></p><div id="place-map" class="map" aria-label="${p.isClothing ? t("舊衣回收箱地圖", "Clothing recycling bin map") : t("垃圾桶地圖", "Bin map")}"></div><p class="meta">${p.isClothing ? t("使用定位或點選地圖，依直線距離排序。", "Use your location or select a map point to sort by straight-line distance.") : t("點地圖可依距離排序。開放時間待確認。", "Tap the map to sort by distance. Opening hours unverified.")}</p></div>` : ""}
        <div id="pilot-routes"></div>
        ${p.isBins ? '<div id="listing"></div>' : `<details class="tracker-details" id="stop-list-details"><summary><span>${p.mode === "stops" ? t("站點班表", "Stop timetable") : t("收受點清單", "Drop-off list")}</span><small id="stop-count"></small></summary><div class="details-body" id="listing"></div></details>`}
        ${showBinMap ? "</div>" : ""}
        <p id="reminder-state" class="meta" role="status"></p>
        <p class="source-line">${esc(snap.publisher)} · <a href="${url(snap.catalog)}">${esc(snap.title)}</a> · <a href="${url(snap.license_url)}">${esc(snap.license)}</a>${sourceDates(snap.catalog)}</p>
        ${otherSources.length ? `<details><summary>${t("其他查核來源", "Supporting sources")}</summary><ul>${otherSources.map(a => `<li>${a}</li>`).join("")}</ul></details>` : ""}`;
    if (!p.isBins) {
      $("place-controls").replaceChildren($("place-tools"));
      if (!p.routeId) $("map-title").textContent = p.mode === "facilities" ? t("限時收受點", "Timed drop-offs") : t("收運站點", "Pickup stops");
      $("show-list").hidden = false;
      if (!p.routeId) {
        $("place-tools").querySelector(".place-options").append($("show-list").parentElement);
        $("map-title").closest(".tracker-heading").hidden = true;
      }
      $("show-list").onclick = () => {
        $("stop-list-details").open = true;
        $("stop-list-details").querySelector("summary").focus({preventScroll: true});
        $("stop-list-details").scrollIntoView({block: "start"});
      };
    } else if ($("show-bin-list")) {
      $("show-bin-list").onclick = () => {
        $("listing").tabIndex = -1;
        $("listing").focus({preventScroll: true});
        $("listing").scrollIntoView({block: "start"});
      };
    }
    if (citywide) {
      $("district").disabled = true;
      $("district").firstElementChild.textContent = t("全市班表（未列行政區）", "Citywide timetable (districts unlisted)");
    }
    if (!p.isBins) {
      const list = $("stop-list-details");
      const initial = Boolean(p.routeId || !map || !snap.records.some(coordinates));
      const paired = getComputedStyle(list.closest(".place-workspace")).display === "grid";
      list.open = p.draft?.list ?? (initial || paired);
    }
    $("district").onchange = (e) => {
      p.district = e.target.value;
      if (!p.isBins) {
        p.refreshDirectoryVisits = null;
        $("pickup-services").innerHTML = pickupServices(p.guide, p.area, p.district);
        bindRouteDirectory($("pickup-services"), p);
      }
      p.village = "";
      p.page = 0;
      syncPlaceFilters(p);
      updateList();
    };
    $("place-query").oninput = (e) => {
      p.q = e.target.value;
      p.page = 0;
      if (p.isClothing) syncPlaceFilters(p);
      updateList();
    };
    if ($("all-stop-dates")) $("all-stop-dates").onclick = () => {
      p.allDates = !p.allDates;
      p.page = 0;
      $("date").disabled = p.allDates;
      watchPlaceFleet(p);
      $("all-stop-dates").setAttribute("aria-pressed", String(p.allDates));
      map?.closePopup();
      updateList();
    };
    if ($("stream")) $("stream").onchange = e => {
      p.stream = e.target.value;
      clearItemFilter(p);
    };
    if ($("date")) $("date").onchange = e => {
      const valid = e.target.validity.valid && /^\d{4}-\d{2}-\d{2}$/.test(e.target.value);
      $("date-error").textContent = valid ? "" : t(`請選擇有效日期。仍顯示 ${p.date} 的班表。`, `Choose a valid date. Still showing ${p.date}.`);
      if (!valid) {
        e.target.value = p.date;
        return;
      }
      p.date = e.target.value;
      refreshTimetable(p);
    };
    if ($("bin-kind"))
      $("bin-kind").onchange = (e) => {
        p.kind = e.target.value;
        p.page = 0;
        updateList();
      };
    if ($("locate")) $("locate").onclick = () => locate(p);
    if ($("saved"))
      $("saved").onclick = () => {
        p.onlySaved = !p.onlySaved;
        $("saved").setAttribute("aria-pressed", p.onlySaved);
        p.page = 0;
        updateList();
      };
    if (showBinMap) initMap(p);
    if (map) {
      // The map can resize when the timetable loads, text grows or a hinge moves.
      const pane = $("place-map");
      const workspace = pane.closest(".place-workspace");
      const paired = () => getComputedStyle(workspace).display === "grid";
      let wasPaired = paired();
      map.invalidateSize({animate: false});
      p.mapLayout?.disconnect();
      p.mapLayout = new ResizeObserver(() => {
        if (active !== p) return;
        const split = paired();
        // Unfold to reveal results. Folding must not close an active stop.
        if (split && !wasPaired && !p.isBins) $("stop-list-details").open = true;
        wasPaired = split;
        map.invalidateSize({animate: false});
      });
      p.mapLayout.observe(pane);
    }
    const draft = p.draft;
    updateList(!draft?.center);
    if (draft) {
      if (map && draft.center) {
        map.setView(draft.center, draft.zoom, {animate: false});
        p.userMoved = true;
        if (draft.selected) p.stops?.open(draft.selected);
        if (draft.bin) {
          p.clothingMarkers?.restore(draft.bin);
          layer.getLayers().find(m => m.options.binId === draft.bin)?.openPopup();
        }
      }
      window.scrollTo(0, draft.scroll);
      p.draft = null;
    }
  } catch (e) {
    if (id !== generation || p.attempt !== attempt) return;
    $("place-panel").innerHTML =
      `<p role="alert">${t("班表或地點資料載入失敗。", "The local dataset could not be loaded.")}</p><button id="retry-data">${t("重試", "Retry")}</button> ${link(p)}`;
    $("retry-data").onclick = () => loadMode(p);
  }
}

function refreshTimetable(p) {
  p.page = 0;
  map?.closePopup();
  syncPlaceFilters(p);
  watchPlaceFleet(p);
  p.refreshDirectoryVisits?.();
  updateList();
}

function clearItemFilter(p) {
  p.days = [];
  p.itemName = state.item = state.condition = "";
  refreshTimetable(p);
}

function stopActions(p, r, saved) {
  return trackPickupLink(p.area.id, r, p.date, p.stream, p.days.join(",")) +
    `${r.route_order_known === false ? "" : `<button data-route="${esc(r.route_id)}">${t("路線站序", "Route stops")}</button>`}<button data-save="${esc(r.id)}" aria-pressed="${!!saved}">${icon("star")} ${saved ? t("已儲存", "Saved") : t("儲存", "Save")}</button>${!p.allDates ? trackerReminderControl(p.area.id, r, p.date, p.stream, p.days) : ""}`;
}
function stopEvidence(row) {
  return Object.values(row.days_correction || {}).map(c => `<p><a href="${url(c.source_url)}">${c.published ? t("更新班表", "Revised timetable") : t("核實收運日", "Verified service days")} · ${esc(c.published || c.verified_from)}</a></p>`).join("");
}
function facilityLink(p, row) {
  const href = route("trucks", {area: p.area.id, date: p.date, district: p.district, facility: row.id});
  return `<a class="button" href="${esc(href)}">${t("查看收受點", "Drop-off details")}</a>`;
}
function walkLink(r, city) {
  const label = r.house_reference ? t("依班表地點查詢步行路線 ↗", "Walking directions to the printed location ↗") :
    r.point_basis === "road_intersection" ? t("步行至路口 ↗", "Walk to the intersection ↗") :
    r.point_basis === "house_number" ? t("步行至門牌位置 ↗", "Walk to house number ↗") : t("步行路線 ↗", "Walk here ↗");
  return `<a class="button" href="${url(walkingDirections(r, city))}">${label}</a>`;
}
function mapPopup(p, row, kind) {
  const el = document.createElement("div");
  el.className = "tracker-popup";
  if (kind === "vehicle") {
    el.innerHTML = `<span class="badge">${t("最近回報", "Recent GPS fix")}</span><h3>${esc(row.id)}</h3>
       <p>${t("路線", "Route")} ${vehicleRouteLabel(p, row.route)}</p><p>${esc(row.address)}</p>
       <small>${esc(observationTime(row))} · ${t("臺灣時間", "Taiwan time")}</small>`;
  } else {
    const isStop = p.mode === "stops";
    const label = row.house_reference ? t("參考門牌", "Reference house") : isStop ?
      (p.allDates ? t("收運站點", "Collection stop") : t("預定站點", "Scheduled stop")) : t("限時收受點", "Timed drop-off");
    el.innerHTML = `<span class="badge">${label}</span><h3>${wasteText(row.addr)}</h3>
       <p>${isStop ? `${esc(row.time)}${row.end_time ? "–" + esc(row.end_time) : ""} · ${wasteText(row.route)} ${esc(row.run || "")}` : esc(row.operator)}</p>
       ${row.point_basis === "house_number" ? `<p>${esc(houseReferenceNote(row) || t("此點為市府門牌參考位置，候車請依班表所列路側。", "This pin shows the approximate house-number location. Follow the timetable address for the pickup side of the street."))} <a href="${url(row.point_source_url)}">${t("門牌資料", "Address source")}</a></p>` : ""}
       ${row.point_basis === "road_intersection" ? `<p>${t("此點為班表所列路口的參考位置。", "This pin marks the intersection named in the timetable.")} <a href="${url(row.point_source_url)}">${t("路口資料", "Intersection source")}</a></p>` : ""}
       ${stopEvidence(row)}
       ${row.note ? `<p>${wasteText(row.note)}</p>` : ""}
       <div class="actions">${isStop ? stopActions(p, row, readSavedStops().get(p.area.id)?.has(row.id)) : facilityLink(p, row)}${walkLink(row, p.area.name_zh)}</div><small data-popup-feedback role="status"></small>`;
    el.addEventListener("click", (event) => {
      if (event.target.closest("button")) {
        event.stopPropagation();
        clickPlace(event, p);
      }
    });
  }
  return el;
}
function clearRoute(p) {
  if (p.routeLine) {
    p.routeLine.remove();
    p.routeLine = null;
  }
  if ($("route-info")) $("route-info").replaceChildren();
}

function initMap(p) {
  if (!globalThis.L) {
    $("place-map").hidden = true;
    return;
  }
  const firstBin = p.isClothing && p.snap.records.find(coordinates);
  map = L.map("place-map", { scrollWheelZoom: false, preferCanvas: p.isClothing }).setView(
    p.focus || (firstBin && [firstBin.lat, firstBin.lon]) ||
      { taichung: [24.15, 120.67], kaohsiung: [22.63, 120.3] }[p.area.id] || [
        25.04, 121.54,
      ],
    12,
  );
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).on("tileerror", () => {
    if (active !== p || p.tileWarning) return;
    p.tileWarning = true;
    const message = document.createElement("p");
    message.className = "meta";
    message.textContent = t("部分地圖無法顯示，仍可查詢清單。", "Some map tiles are unavailable. You can still use the list.");
    $("place-map").before(message);
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  if (!p.isBins) {
    p.stops = trackedLayer(map, "stop", (row, kind) => mapPopup(p, row, kind));
    p.vehicles = trackedLayer(map, "vehicle", (row, kind) =>
      mapPopup(p, row, kind),
    );
    const preserveView = () => {
      p.userMoved = true;
    };
    map
      .getContainer()
      .addEventListener("pointerdown", preserveView, { passive: true });
    map.getContainer().addEventListener("keydown", preserveView);
    return;
  }
  if (p.isClothing) p.clothingMarkers = clothingBinMarkers(map, walkLink);
  map.on("click", (e) => {
    if (!p.snap) return;
    p.focus = [e.latlng.lat, e.latlng.lng];
    p.page = 0;
    if (p.isClothing) $("geo-status").textContent = t("已依所選地圖位置排序", "Sorted from the selected map point");
    updateList(false);
  });
}
function locate(p) {
  const status = $(p.isBins ? "geo-status" : "map-feedback");
  if (!navigator.geolocation) {
    status.textContent = t(
      "瀏覽器不支援定位。",
      "Location unavailable in this browser.",
    );
    return;
  }
  status.textContent = t("正在取得位置…", "Locating…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (active !== p) return;
      p.focus = geo = [pos.coords.latitude, pos.coords.longitude];
      p.page = 0;
      status.textContent = t("已依您的位置排序", "Sorted from your location");
      if (!p.isBins && map) {
        p.userMoved = true;
        layer.clearLayers();
        L.circleMarker(p.focus, {
          radius: 6,
          color: "#fff",
          weight: 2,
          fillColor: "#295bc0",
          fillOpacity: 1,
        })
          .bindTooltip(t("我的位置", "My location"))
          .addTo(layer);
        map.setView(p.focus, 15);
      }
      if (p.snap) updateList(p.isBins);
    },
    () => {
      if (active === p)
        status.textContent = t(
          "無法定位。請選行政區或點選地圖。",
          "Location unavailable. Select a district or a map point.",
        );
    },
    { timeout: 10000, maximumAge: 300000 },
  );
}
function drawMarkers(rows) {
  if (!map || !active) return;
  layer.clearLayers();
  for (const row of rows) {
    if (!coordinates(row)) continue;
    const label = document.createElement("span");
    label.textContent = row.addr;
    L.circleMarker([row.lat, row.lon], {
      binId: row.id, radius: 6,
      weight: 2,
      color: "#fff",
      fillColor: "#1a6349",
      fillOpacity: 1,
    })
      .addTo(layer)
      .bindPopup(label);
  }
  if (active.focus)
    L.circleMarker(active.focus, { radius: 5, color: "#345996" })
      .bindTooltip(t("距離起點", "Distance origin"))
      .addTo(layer);
}
function locateRow(row) {
  if (!map || !row.id || !coordinates(row)) return "";
  return `<button data-map-place="${esc(row.id)}">${icon("pin")} ${t("在地圖上顯示", "Show on map")}</button>`;
}

function visitRow(p, r, dist, saved, expanded) {
  const time = [r.time, r.end_time].filter(Boolean).join("–");
  const location = [r.district, r.village, dist !== null && (dist >= 1000 ? (dist / 1000).toFixed(1) + " km" : dist + " m")].filter(Boolean);
  const materials = materialOrder.filter(key => p.allDates
    ? r.days?.[key]?.length : eligible(r, p.date, key, [], p.cal, p.reportedStreams));
  const qualifier = timetableQualifier(r);
  return `<article class="place-row">
    <details class="visit-options" data-visit-id="${esc(r.id)}" ${expanded ? "open" : ""}>
      <summary>
        <span class="visit-title"><b>${esc(time)}</b> ${qualifier ? esc(qualifier) : ""}${saved ? ` · ${t("已收藏", "Saved")}` : ""}</span>
        <strong>${wasteText(r.addr)}</strong>
        <span class="visit-area">${esc(location.join(" · "))}</span>
        <span class="stop-materials">${materials.map(key => wasteLabel(key)).join(" ") || t("收運類別待確認", "Materials unconfirmed")}</span>
      </summary>
      <p>${wasteText(r.route)} ${esc(r.run || "")}</p>
      ${r.house_reference ? `<p>${esc(houseReferenceNote(r))}</p>` : ""}
      ${r.note ? `<p>${wasteText(r.note)}</p>` : ""}
      <div class="actions">${stopActions(p, r, saved)}${locateRow(r)}${walkLink(r, p.area.name_zh)}</div>
      <small data-alert-feedback role="status"></small>${stopEvidence(r)}
    </details></article>`;
}

function rememberVisitFocus() {
  const focused = document.activeElement;
  const row = focused.closest(".visit-options");
  if (!row) return;
  const index = [...$("listing").querySelectorAll(".visit-options")].indexOf(row);
  const selector = ["summary", "[data-save]", "[data-route]", "[data-map-place]", "[data-remind]", "[data-track-pickup]", 'a[href*="maps/dir"]'].find(s => focused.matches(s));
  return () => {
    const rows = [...$("listing").querySelectorAll(".visit-options")];
    const same = rows.find(el => el.dataset.visitId === row.dataset.visitId);
    const fallback = same || rows[Math.min(index, rows.length - 1)];
    const next = same?.querySelector(selector) || fallback?.querySelector("summary") || $("stop-list-details").querySelector("summary");
    next.focus({preventScroll: true});
    if (!same) {
      $("reminder-state").textContent = t("原班次已不在清單內。", "The previous pickup is no longer listed.");
      next.scrollIntoView({block: "nearest"});
    }
  };
}

function updateList(fit = true) {
  const p = active;
  if (!p?.snap || !$("listing")) return;
  if (p.mode === "stops" && (p.area.arrival_routes || p.area.route_relay || p.area.id === "tainan" || chiayiTrips(p.area).length)) {
    const relay = p.area.route_relay;
    const routes = [...(p.area.arrival_routes || []), ...(relay?.routes || []).filter(id => canReadNewTaipeiRoute(relay, id))];
    const material = !p.stream || p.stream === "general" ? "garbage" : p.stream;
    const trips = tainanAssignments(p.area, p.date);
    const chiayi = gps.permitted(p.feed) ? chiayiTrips(p.area) : [];
    const estimateScopes = (p.area.city_estimate_scopes || []).filter(scope => scope.stream === material);
    const ids = [...routes, ...trips.map(trip => trip.route_id), ...estimateScopes.map(scope => scope.route)];
    ids.push(...chiayi.map(trip => trip.route_id));
    const candidates = new Map(ids.map(id => [id, []]));
    for (const row of p.snap.records) {
      if ((!p.routeId || p.routeId === row.route_id) && (!p.district || row.district === p.district)) candidates.get(row.route_id)?.push(row);
    }
    const serves = row => eligible(row, p.date, material, p.days, p.cal, p.reportedStreams);
    const entries = [];
    for (const scope of estimateScopes) {
      const visits = candidates.get(scope.route).filter(row => serves(row) && scopedCityEstimate([scope],row,p.date,material));
      const visit = nearestScheduledWindow(visits, p.date);
      if (visit) entries.push(visit);
    }
    for (const id of routes) {
      const group = candidates.get(id).sort((a, b) => a.sequence - b.sequence);
      const visits = group.filter(serves);
      if (relay?.routes.includes(id)) {
        if (material !== "garbage" || !sameReviewedNewTaipeiRun(relay.reviewed_weekday, group, visits)) continue;
      } else if (!(p.area.arrival_streams?.[id] || ["garbage", "recycling"]).includes(material)) continue;
      const visit = nearestScheduledWindow(visits, p.date);
      if (visit) entries.push(visit);
    }
    if (material === "garbage") {
      for (const trip of chiayi) {
        const visits = candidates.get(trip.route_id).filter(row => serves(row) && chiayiVisit(p.area, row, p.date, "general"));
        const visit = nearestScheduledWindow(visits, p.date);
        if (visit) entries.push(visit);
      }
      for (const trip of trips) {
        const windows = new Map(trip.visits.map(v => [v.stop, v]));
        const visits = candidates.get(trip.route_id).filter(r => windows.has(r.id) && serves(r))
          .map(r => ({...r, end_time: windows.get(r.id).end}));
        const visit = nearestScheduledWindow(visits, p.date);
        if (visit) entries.push(visit);
      }
    }
    $("pilot-routes").innerHTML = entries.map(r => `<a class="button" data-pilot-route href="${esc(pickupUrl(p.area.id, r, p.date, p.stream || "general", p.days.join(",")))}">${t("查看試辦路線", "Preview pilot route")} · ${esc(r.district)} · ${esc(r.route)} · ${esc(r.time)}</a>`).join("");
  }
  if ($("stop-key-label")) $("stop-key-label").textContent = p.mode === "facilities"
    ? t("限時收受點", "Timed drop-off") : p.hasHouseOffsets ? t("站點及參考門牌", "Pickup stops and reference houses") :
      p.allDates ? t("收運站點", "Collection stop") : t("預定站點", "Scheduled stop");
  const query = p.q
    .trim()
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("台", "臺");
  const saved = readSavedStops().get(p.area.id),
    ex = exception(districtCalendar(p.cal, p.district), p.date) || exception(p.cal, p.date);
  const englishDistricts = p.isClothing ? districtsForArea(p.area.id) : {};
  const matching = p.snap.records.filter(
    (r) =>
      (p.mode !== "stops" || !p.routeId || r.route_id === p.routeId) &&
      (!p.district || r.district === p.district) &&
      (!p.village || r.village === p.village) &&
      (!p.kind || r.kind === p.kind) &&
      (!p.onlySaved || saved?.has(r.id)) &&
      (!query ||
        [r.addr, r.route, r.route_id, r.operator, r.village, r.district, r.permit, englishDistricts[r.district],
          ...(p.isClothing ? [p.area.name_zh + r.addr, p.area.name_zh + r.district + r.addr,
            p.area.name_zh + r.district + (r.village || "") + r.addr] : [])]
          .join(" ")
          .normalize("NFKC")
          .toLowerCase()
          .replaceAll("台", "臺")
          .includes(query)),
  );
  const time = taiwanTime(),
    upcomingOnly = p.date === today();
  const results =
    p.mode === "stops" && p.allDates
      ? matching.filter(r => r.time_basis !== "superseded" && (!p.stream || r.days?.[p.stream === "general" ? "garbage" : p.stream]?.length))
      : p.mode === "stops" ? matching.filter(
          (r) =>
            eligible(r, p.date, p.stream, p.days, p.cal, p.reportedStreams) &&
            (!upcomingOnly || (r.end_time || r.time) >= time),
        )
      : matching;
  const d = (r) => distance(...p.focus, r.lat, r.lon);
  const ordered = p.focus
    ? results
        .map((r) => [r, d(r)])
        .sort((a, b) => a[1] - b[1])
        .map((a) => a[0])
    : results
        .slice()
        .sort(
          (a, b) =>
            (a.time || "").localeCompare(b.time || "") ||
            a.district.localeCompare(b.district, "zh-TW") ||
            a.addr.localeCompare(b.addr, "zh-TW"),
        );
  const total = ordered.length;
  p.page = Math.min(p.page, Math.max(0, Math.ceil(total / p.limit) - 1));
  p.list = ordered.slice(p.page * p.limit, p.page * p.limit + p.limit);
  const nextDate =
    p.mode === "stops" && !p.allDates && !total && matching.length
      ? Array.from({ length: 7 }, (_, i) => offsetDate(p.date, i + 1)).find(
          (date) =>
            matching.some((r) => eligible(r, date, p.stream, p.days, p.cal, p.reportedStreams)),
        )
      : null;
  const count = [p.district, p.village, p.kind, p.mode === "stops" && p.stream, p.onlySaved, p.allDates].filter(Boolean).length;
  $("filter-count").textContent = count ? `(${count})` : "";
  const note =
    (p.mode === "stops" && (p.itemName || p.days.length)
      ? `<button id="clear-item-filter">${esc([p.itemName, p.days.map(shortWeekday).join(" / ")].filter(Boolean).join(" · "))} · ${t("移除", "Remove")} ×</button>` : "") +
    (p.mode === "stops" && p.reportedStreams && p.stream && !p.reportedStreams.includes(p.stream === "general" ? "garbage" : p.stream)
      ? `<p class="notice">${t("站點資料未列此類收運日。", "The stop dataset does not publish days for this material.")} ${link(p)}</p>` : "") +
    (ex && p.mode === "stops" && !p.allDates
      ? `<p class="notice">${wasteText(local(ex.note))} <a href="${url(ex.source_url)}">${t("官方公告", "Service notice")}</a>${sourceDates(ex.source_url)}</p>`
      : "") +
    (nextDate
      ? `<p class="notice">${t("下次預定收運", "Next scheduled pickup")} <button data-date="${nextDate}">${nextDate} ${icon("arrow")}</button></p>`
      : "");
  if (p.lastNote !== note) {
    p.lastNote = note;
    $("service-note").innerHTML = note;
    if ($("clear-item-filter")) $("clear-item-filter").onclick = () => {
      clearItemFilter(p);
      $("date").focus();
    };
  }
  const open = p.draft?.visits ?? expandedVisits();
  const restoreFocus = rememberVisitFocus();
  $("listing").innerHTML =
    `<div class="section-line">${map ? `<button data-map>${t("顯示地圖", "Show map")}</button>` : ""}<h3${p.isClothing ? ' role="status"' : ""}>${total ? `${p.page * p.limit + 1}–${Math.min((p.page + 1) * p.limit, total)} / ${total}` : t("沒有符合的地點", "No matching locations")}</h3>${p.mode === "stops" ? `<span>${p.allDates ? t("不限日期 · 臺灣時間", "All dates · Taiwan time") : t("預定班表 · 臺灣時間", "Scheduled · Taiwan time")}</span>` : ""}</div>` +
    p.list
      .map((r) => {
        const dist = p.focus && coordinates(r) ? Math.round(d(r)) : null;
        if (p.isClothing) return clothingBinListRow(r, dist, walkLink, !!map);
        if (p.mode === "stops") return visitRow(p, r, dist, saved?.has(r.id), open.has(r.id));
        const note =
          r.kind === "timed_facility"
            ? `${esc(r.operator || "")} · ${wasteText(r.note || t("開放時間未確認", "Hours unverified"))}`
            : `${t(...names[r.kind])} · ${esc(r.operator)}`;
        return (
          `<article class="place-row"><div><strong>${wasteText(r.addr)}</strong><p>${esc(r.district)} ${r.village ? esc(r.village) : ""}${dist !== null ? " · " + (dist >= 1000 ? (dist / 1000).toFixed(1) + " km" : dist + " m") : ""}</p><p>${note}${timetableQualifier(r) ? " · " + esc(timetableQualifier(r)) : ""}</p>${r.house_reference ? `<p>${esc(houseReferenceNote(r))}</p>` : ""}${r.note && r.kind !== "timed_facility" ? `<p>${wasteText(r.note)}</p>` : ""}</div><div class="actions">` +
          (p.mode === "facilities" ? facilityLink(p, r) : "") + locateRow(r) + walkLink(r, p.area.name_zh) +
          "</div></article>"
        );
      })
      .join("") +
    `<div class="filters">${p.page ? `<button data-page="-1">${t("上一頁", "Previous")}</button>` : ""}${(p.page + 1) * p.limit < total ? `<button data-page="1">${t("下一頁", "Next")}</button>` : ""}</div>`;
  restoreFocus?.();
  if (!p.isBins) {
    const listLabel = t(`清單 (${total.toLocaleString(state.lang)})`, `List (${total.toLocaleString(state.lang)})`);
    if ($("show-list").textContent !== listLabel) $("show-list").textContent = listLabel;
    if ($("stop-count"))
      $("stop-count").textContent = total.toLocaleString(state.lang);
    p.stops?.update(results);
    if (fit) {
      clearRoute(p);
      if (!p.didFitVehicles || p.q || p.district || p.onlySaved) p.stops?.fit();
    }
    return;
  }
  p.clothingMarkers?.update(results);
  drawMarkers(p.isClothing ? [] : p.list);
  if (p.clothingMarkers && fit && !p.focus) {
    p.clothingMarkers.fit();
    return;
  }
  if (fit && map) {
    const coords = p.list.filter(coordinates).map((r) => [r.lat, r.lon]);
    if (coords.length)
      map.fitBounds(L.latLngBounds(coords), {
        padding: [24, 24],
        maxZoom: 16,
        animate: false,
      });
  }
}
function clickPlace(e, p) {
  const node = e.target.closest("button");
  if (!node) return;
  const d = node.dataset;
  if (node.hasAttribute("data-map") && map) {
    $("place-map").focus({preventScroll: true});
    $("place-map").scrollIntoView({block: "center"});
  }
  if (d.page) {
    p.page += Number(d.page);
    updateList(p.isBins);
    const target = $(p.isBins ? "listing" : "stop-list-details");
    target.scrollIntoView({block: "start"});
    const focus = target.querySelector("summary") || target.querySelector("h3");
    if (focus) {
      if (focus.tagName === "H3") focus.tabIndex = -1;
      focus.focus({preventScroll: true});
    }
  }
  if (d.mapPlace && map) {
    if (p.isBins) {
      const bin = layer.getLayers().find(marker => String(marker.options.binId) === d.mapPlace);
      if (bin) {
        map.setView(bin.getLatLng(), Math.max(map.getZoom(), 16), {animate: false});
        bin.openPopup();
      }
    } else {
      p.userMoved = true;
      p.stops?.locate(d.mapPlace);
    }
    $("place-map").focus({preventScroll: true});
    $("place-map").scrollIntoView({block: "nearest"});
  }
  if (d.mapBin) {
    p.clothingMarkers?.open(d.mapBin);
    $("place-map").scrollIntoView({block: "nearest"});
  }
  if (d.date) {
    $("date").value = d.date;
    $("date").dispatchEvent(new Event("change"));
    $("date").focus();
  }
  if (d.save) {
    const saved = node.getAttribute("aria-pressed") !== "true";
    setStopSaved(p.area.id, d.save, saved);
    node.setAttribute("aria-pressed", saved);
    node.innerHTML =
      icon("star") +
      " " +
      (saved ? t("已儲存", "Saved") : t("儲存", "Save"));
    updateList(false);
  }
  if (d.route) {
    const rows = p.snap.records
      .filter((r) => r.route_id === d.route)
      .sort((a, b) => a.sequence - b.sequence || a.time.localeCompare(b.time));
    clearRoute(p);
    const routePoints = rows.filter(coordinates).map((r) => [r.lat, r.lon]);
    if (map && routePoints.length) {
      map.closePopup();
      p.routeLine = L.polyline(rows[0]?.route_complete === false ? [] : mappedStopSegments(rows), {
        color: "#285248",
        weight: 3,
        dashArray: "7 6",
        interactive: false,
      }).addTo(map);
      map.fitBounds(L.latLngBounds(routePoints), {
        padding: [28, 28],
        maxZoom: 16,
        animate: false,
      });
    }
    $("route-info").innerHTML =
      `<div class="notice"><div class="row"><strong>${esc(rows[0]?.route)} · ${t("站序示意", "Scheduled stop sequence")}</strong><button data-collapse="1" aria-label="${t("關閉路線", "Close route")}">×</button></div><details><summary>${t("依序查看站點", "View ordered stops")} (${rows.length})</summary><ol>${rows.map((r) => `<li>${esc(r.time)} · ${wasteText(r.addr)}</li>`).join("")}</ol></details></div>`;
    $("route-info").scrollIntoView({ block: "nearest" });
  }
  if (d.collapse) clearRoute(p);
  if (d.gps && map) {
    p.vehicles.open(d.gps);
    $("place-map").scrollIntoView({ block: "center" });
  }
}

export function showFacilityPreview(container, area, selection) {
  let disposed = false;
  const {date, stream, district} = selection;
  const back = `<p><a href="${esc(route("trucks", {area: area.id, date, stream, district, mode: "facilities"}))}">${t("返回地點", "Back to places")}</a></p>`;
  const official = `<p><a href="${url(area.tracker_url)}">${t("當地清運服務", "Local waste service")}</a></p>`;
  const title = t("限時收受點", "Timed drop-off");
  const panel = document.createElement("section");
  panel.className = "pickup-preview";
  container.onclick = null;
  container.replaceChildren(panel);

  function unavailable(message, retry = false) {
    panel.innerHTML = `${back}<h1>${title}</h1><p role="status">${message}</p>${official}${
      retry ? `<button data-retry>${t("重試", "Retry")}</button>` : ""}`;
    if (retry) panel.querySelector("[data-retry]").onclick = load;
  }

  async function load() {
    if (!area.facilities_source) {
      unavailable(t("尚未收錄此地區的定點收運資料。", "The timed drop-off directory is unavailable here."));
      return;
    }
    panel.innerHTML = `${back}<p role="status">${t("載入收受點…", "Loading drop-off…")}</p>`;
    let snapshot;
    try {
      snapshot = await loadPlaceSnapshot(area.facilities_source);
    } catch {
      if (!disposed) unavailable(t("無法載入收受點資料。", "The drop-off directory could not be loaded."), true);
      return;
    }
    if (disposed) return;
    const row = snapshot.records.find(place => place.id === selection.facility);
    if (!row) {
      unavailable(t("目前的名冊找不到此收受點。", "This drop-off is missing from the current directory."));
      return;
    }
    const source = row.source_url || snapshot.catalog;
    const location = [areaName(area), row.district, row.village].filter(Boolean).map(esc).join(" · ");
    const contacts = [row.operator, row.phone].filter(Boolean).map(esc).join(" · ");
    panel.innerHTML = `${back}<header><span class="eyebrow">${location}</span><h1>${esc(row.addr)}</h1><p>${title}</p></header>
      <p>${wasteText(row.note || t("開放時間未確認", "Hours unverified"))}</p>
      ${contacts ? `<p>${contacts}</p>` : ""}
      <p><a href="${url(walkingDirections(row, area.name_zh))}">${t("步行路線", "Walking directions")}</a></p>
      <p class="source-line"><a href="${url(source)}">${t("公布資料", "Publisher source")}</a>${sourceDates(source)}</p>`;
  }
  void load();
  return () => { disposed = true; };
}

export { showPlaces, stopPlaces, eligible, distance };
