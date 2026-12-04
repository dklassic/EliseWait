import {areaName, esc, local, route, state, t, url, weekday} from "./common.js";
import {districtNames} from "./collection-days.js";

// The provider opens at its area picker. Copy its visible labels so the
// resident can find the township even when its spelling differs from ours.
function residentVehicleMap(guide, area, district, existingLink) {
  const map = guide.resident_vehicle_map;
  if (!district || !map?.districts[area.id]?.includes(district)) return "";
  const countyMenu = map.menu_names[area.name_zh] || area.name_zh;
  const townMenu = map.menu_names[district] || district;
  const instructions = esc(t(`在${map.name}的「區域設定」選擇${countyMenu}、${townMenu}，再按放大鏡查詢清運車輛及站點。`,
    `In ${map.name}, choose ${countyMenu} → ${townMenu} under 區域設定 (region settings), then press the search icon to see vehicles and stops.`));
  const link = existingLink === map.url ? "" : `<a class="button" href="${url(map.url)}">${esc(t(`開啟${map.name}車輛地圖`, `Open the ${map.name} vehicle map`))} ↗</a>`;
  return `<div data-resident-vehicle-map>${link}<p class="meta">${instructions}</p></div>`;
}

function cleanbusLinks(provider, area, district) {
  if (!provider) return "";
  if (provider.map_districts[area.id]?.includes(district)) {
    const region = area.name_zh + district;
    return `<div data-cleanbus-map><a class="button" href="${url(provider.map_url)}">${t("開啟清運e點通車輛地圖", "Open the 清運e點通 vehicle map")} ↗</a>
      <p class="meta">${esc(t(`在「請點選行政區域」選擇「${region}」，輸入附近路名後查詢。`,
        `Under 請點選行政區域 (region), choose ${region}, enter a nearby street name, and search.`))}</p></div>`;
  }
  const app = provider.app_regions.find(r => r.area === area.id && (r.region === area.name_zh || r.region === district));
  if (!app) return "";
  const stores = app.stores.map(store => {
    const name = store === "android" ? "Google Play" : "App Store";
    return `<a class="button" href="${url(provider[store + "_url"])}">清運e點通 · ${name} ↗</a>`;
  });
  return `<div data-cleanbus-app>${stores.join(" ")}<p class="meta">${esc(t(
    `清運e點通行動版列有${app.region}。請在 App 選取服務區域後查詢清運點。`,
    `The 清運e點通 mobile app lists ${app.region}. Select the service area in the app to look up pickup stops.`))}</p></div>`;
}

// Taoyuan's live picker opens at its home page. It renumbers the visible list
// after removing skipped visits, so use the operator's exact stop label.
export function taoyuanStopPicker(area, row, stream, date, currentDate) {
  if (area.id !== "taoyuan" || date !== currentDate || row.point_basis !== "operator_stop"
      || row.point_source_url !== area.tracker_url || url(area.tracker_url) === "#") return "";
  const material = stream === "general" ? "garbage" : stream;
  const day = weekday(date);
  const scope = area.official_stop_pickers?.find(p => p.route === row.route_id && p.district === row.district
    && p.route_label === row.route && p.stream === material && p.reviewed <= date && date <= p.review_through
    && p.weekdays.includes(day) && row.days?.[material]?.includes(day) && p.visits.includes(row.id));
  if (!scope) return "";
  const picker = "即時動態 → " + scope.district + " → " + scope.route_label;
  const instructions = t(`在市府網站選擇「${picker}」，再查找「${row.addr}」。預估時間與車輛回報時間請以市府頁面為準。`,
    `Choose ${picker}, then find “${row.addr}”. Check the city’s estimate and vehicle report time on that page.`);
  return `<div data-taoyuan-stop-picker><a class="button" href="${url(area.tracker_url)}">${t("開啟桃園垃圾車即時動態", "Open Taoyuan’s live truck tracker")} ↗</a><p class="meta">${esc(instructions)}</p></div>`;
}

export function tainanStopStatus(area, row, stream, date, currentDate) {
  const status = area.official_stop_status;
  if (area.id !== "tainan" || stream !== "general" || date !== currentDate || !status ||
      date < status.reviewed || date > status.review_through || !status.weekdays?.includes(weekday(date)) ||
      !row.days?.garbage?.includes(weekday(date))) return "";
  const stop = status.stops.find(ref => ref.id === row.id && ref.route_id === row.route_id && ref.sequence === row.sequence && ref.addr === row.addr &&
    ref.time === row.time && ref.district === row.district);
  if (!stop) return "";
  const instruction = t(`在市府地圖點選「${stop.operator_route || status.operator_route}」的「${row.addr}」，查看「預計時間」或「已到達」。`,
    `Select “${row.addr}” on the city map for route ${stop.operator_route || status.operator_route} to see its estimated time or 已到達 (arrived) status.`);
  return `<div data-tainan-stop-status><a class="button" href="${url(stop.url)}">${t("在臺南市地圖查看本站動態", "Check this stop on Tainan’s live map")} ↗</a><p class="meta">${esc(instruction)}</p></div>`;
}

export function hsinchuStopStatus(area, row, stream, date, currentDate) {
  const status = area.official_stop_status;
  if (area.id !== "hsinchu-city" || stream !== "general" || date !== currentDate || !status ||
      date < status.reviewed || date > status.review_through || row.timetable_source_url !== status.source_url ||
      !row.days?.garbage?.includes(weekday(date))) return "";
  const stop = status.stops.find(ref => ref.id === row.id && ref.route_id === row.route_id && ref.route === row.route &&
    ref.addr === row.addr && ref.time === row.time && ref.end_time === row.end_time && ref.sequence === row.sequence &&
    ref.district === row.district && ref.scheduled_plate === row.scheduled_plate);
  if (!stop) return "";
  return `<div data-hsinchu-stop-status><a class="button" href="${url(stop.url)}">${t("在新竹市即時地圖查看本站", "Open this stop on Hsinchu City’s live map")} ↗</a><p class="meta">${esc(t(
    `市府地圖會選取「${row.addr}」。開啟站點卡可查看預估時間、車輛位置及行經路線。`,
    `The city map selects “${row.addr}”. Its stop card shows the city’s estimate, vehicle location and route when available.`))}</p></div>`;
}

export function keelungRouteStatus(area, row, stream, date, currentDate) {
  if (area.id !== "keelung" || stream !== "general" || date !== currentDate ||
      !row.days?.garbage?.includes(weekday(date))) return "";
  const review = row.days_correction?.garbage;
  if (!review?.verified_from || date < review.verified_from) return "";
  const service = area.official_status_routes?.find(s => s.route === row.route_id && s.label === row.route &&
    s.source_url === review.source_url && s.visits.includes(row.id));
  if (!service) return "";
  const instructions = t(`在基隆市環保局路線 ${service.route} 找到「${row.addr}」（${row.time}–${row.end_time}），查看市府回報的清運狀態或預估剩餘分鐘。`,
    `On Keelung EPB’s route ${service.route}, find “${row.addr}” (${row.time}–${row.end_time}) for the city’s collection status or estimated minutes remaining.`);
  return `<div data-keelung-route-status><a class="button" href="${url(service.url)}">${esc(t(`查看基隆 ${service.route} 路線到站狀態`,
    `Check Keelung route ${service.route} arrival status`))} ↗</a><p class="meta">${esc(instructions)}</p></div>`;
}

export function countyRoutePicker(area, row, stream, date, currentDate) {
  const yilan = area.id === "yilan";
  const lienchiang = area.id === "lienchiang";
  if ((!["yilan","lienchiang","kinmen","yunlin"].includes(area.id)) || date !== currentDate || stream !== "general" ||
      !row.days?.garbage?.includes(weekday(date)) || (yilan && !row.service_days?.includes(weekday(date))) || row.note) return "";
  const source = row.days_correction?.garbage?.source_url || row.source_url;
  const service = area.official_status_routes?.find(s => s.district === row.district && s.route === row.route_id &&
    (s.schedule_label || s.label) === row.route && s.source_url === source && s.visits.includes(row.id) && s.reviewed <= date &&
    (!s.weekdays || s.weekdays.includes(weekday(date))));
  if (!service) return "";
  const county = area.name_zh;
  if (area.id === "yunlin") {
    const steps = t(`在「區域設定」選擇雲林縣、${row.district}後按放大鏡，再開啟時刻表，選「${service.label}」，查看第 ${row.sequence} 個清運點「${row.addr}」（表定 ${row.time}）及車輛地圖。`,
      `Under 區域設定, select 雲林縣 → ${row.district} and press search. Open the clock, choose “${service.label}” and find stop ${row.sequence}, “${row.addr}” (scheduled ${row.time}), on the operator’s vehicle map.`);
    return `<div data-yunlin-route-status><a class="button" href="${url(service.url)}">${t("開啟莿桐鄉樂圾通車輛地圖", "Open Citong’s 樂圾通 vehicle map")} ↗</a><p class="meta">${esc(steps)}</p></div>`;
  }
  const label = service.picker_label || service.label;
  const steps = t(`在「區域設定」選擇${county}、${row.district}，按放大鏡。開啟「時刻表」並選擇「${label}」，找到「${row.addr}」（表定 ${row.time}）。`,
    `Under 區域設定, select ${county} → ${row.district} and press the search icon. Open the clock (時刻表), select “${label}” and find “${row.addr}” (scheduled ${row.time}).`);
  const details = lienchiang ? t("選擇站點、關閉時刻表，再按「車輛位置」查看業者回報的位置及更新時間。",
    "Select the stop, close the timetable and press 車輛位置 (vehicle location) to see the operator’s last reported position and update time.") :
    t("頁面會顯示預計抵達、已過站或熄火。", "The operator shows its estimate or a status such as 已過站 (passed) or 熄火 (engine off).");
  const action = lienchiang ? t("開啟連江縣樂圾通地圖", "Open Lienchiang’s 樂圾通 truck map") : yilan ? t("查詢宜蘭縣府到站狀態", "Check Yilan County’s arrival status") :
    t("開啟金門樂圾通地圖", "Open Kinmen’s 樂圾通 truck map");
  return `<div data-${area.id}-route-status><a class="button" href="${url(service.url)}">${action} ↗</a><p class="meta">${esc(steps)} ${esc(details)}</p></div>`;
}

export function cleanbusRouteStatus(area, row, stream, date, currentDate) {
  if (stream !== "general" || date !== currentDate || !row.days?.garbage?.includes(weekday(date))) return "";
  const page = area.cleanbus_routes?.find(p => p.route === row.route_id && date >= p.checked && p.visits.includes(row.id));
  if (!page) return "";
  const label = t(`查看清運e點通「${page.label}」各站狀態`, `Check stops on 清運e點通 route ${page.label}`);
  const position = page.provider_positions?.[row.id] ?? row.sequence;
  const instructions = t(`在清運點列表中找第 ${position} 站「${row.addr}」，查看業者當時顯示的狀態或時間。`,
    `Find stop ${position}, “${row.addr}”, in the pickup list for the operator’s current status or time.`);
  return `<div data-cleanbus-route><a class="button" href="${url(page.url)}">${esc(label)} ↗</a><p class="meta">${esc(instructions)}</p></div>`;
}

export function pickupTrackerLinks(guide, area, district, existingLink, routeStatus = "") {
  return residentVehicleMap(guide, area, district, existingLink) + (routeStatus || cleanbusLinks(guide.cleanbus, area, district));
}

export function pickupServices(guide, area, district = "") {
  const calendar = guide.calendars?.[area.id];
  const names = districtNames(calendar, guide.daily_routes?.[area.id]);
  const place = district ? (state.lang === "en" ? names[district] || district : district) : areaName(area);
  const locality = calendar?.district?.find(entry => entry.name === district);
  const operator = area.operator_services?.find(entry => entry.districts.includes(district));
  const lookup = operator?.url || area.tracker_url;
  const label = operator ? t(operator.zh, operator.en) : t("官方路線查詢", "Official pickup lookup");
  const publications = [...(calendar?.pickup_link || []), ...(locality?.pickup_link || [])];
  const links = new Map(publications.map(entry => [entry.source_url, local(entry.label)]));
  if (locality) {
    for (const entry of [locality, ...(locality.weekday_service || [])]) {
      if (entry.source_url && entry.source_url !== lookup && !links.has(entry.source_url)) {
        links.set(entry.source_url, local(entry.scope) || t("官方收運班表", "Official pickup timetable"));
      }
    }
  }
  const partial = area.schedule_districts;
  let message = "";
  if (area.schedule_partial) {
    message = district && partial?.length && !partial.includes(district)
      ? t("請透過官方查詢查看這個地區的站點班表。", "Use the official lookup for this district’s stops.")
      : t("本站收錄部分已公布路線的站點。其他班次請洽官方查詢。", "This preview covers selected published routes. Use the official lookup for other pickups.");
  } else if (partial && (!district || !partial.includes(district))) {
    const scope = partial.map(name => state.lang === "en" ? names[name] || name : name).join(t("、", ", "));
    message = t(`本站已收錄的站點班表範圍：${scope}。`, `Scheduled stops in this app cover ${scope}.`);
  }
  const towns = !district && (!area.schedule || area.schedule_partial || partial) && Object.keys(names).length
    ? `<details><summary>${t("依鄉鎮市區查詢", "Find a township or district")}</summary>
       <ul>${Object.entries(names).map(([zh, en]) => `<li><a href="${esc(route("trucks", {area: area.id, district: zh, date: state.date, stream: state.stream}))}">${esc(t(zh, en))}</a></li>`).join("")}</ul></details>` : "";
  return `<section class="panel pickup-services" aria-label="${t("地方清運服務", "Local pickup services")}">
    <h2>${esc(place)} · ${t("清運查詢", "Pickup services")}</h2>
    ${message ? `<p>${esc(message)}</p>` : ""}
    <a class="button" href="${url(lookup)}">${esc(label)} ↗</a>
    ${pickupTrackerLinks(guide, area, district, lookup)}
    ${links.size ? `<ul>${[...links].map(([href, title]) => `<li><a href="${url(href)}">${esc(title)}</a></li>`).join("")}</ul>` : ""}
    ${area.ministry_route_entries ? `<details data-route-directory class="tracker-details"><summary>${t("依站點地址或路線查環境部班表", "Find a Ministry timetable by stop address or route")}</summary>
      <div class="details-body"><div data-directory-controls></div>
      <p class="source-line"><a href="${url(guide.ministry_route_directory.source)}">${t("環境部及地方清潔隊", "Ministry of Environment and local cleaning teams")}</a>
      · ${esc(guide.ministry_route_directory.published)} · <a href="${url(guide.ministry_route_directory.terms)}">CC BY 4.0</a></p></div></details>` : ""}
    ${towns}</section>`;
}
