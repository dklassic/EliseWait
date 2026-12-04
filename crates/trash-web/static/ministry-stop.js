import {bindJunctionLookup, junctionControl, ministryJunction} from "./junction-lookup.js";
import {createPickupMap, markPickupJunction} from "./truck-map.js";
import {areaName, esc, exception, local, route, t, today, url, weekday, weekdayLabel} from "./common.js";
import {districtCalendar} from "./collection-days.js";
import {bindPickupShare, loadPlaceSnapshot, relativeWindow} from "./stop-schedules.js";
import {pickupTrackerLinks} from "./pickup-services.js";
import {wasteLabel} from "./waste-types.js";

const valid = /^[0-9]{1,16}$/;
export function ministryStopCard(id) {
  return typeof id === "string" && valid.test(id) ?
    "https://hwms.moenv.gov.tw/dispCore/pmCustom/Route_Cont.aspx?dbid=" + id : "";
}
export function ministryVisitUrl(area, diagram, card, date, stream, days, district) {
  return route("trucks", {area, stop:"ministry-" + diagram + "-" + card, district, date, stream, days});
}

async function selectedCard(cards, id) {
  const index = cards.findIndex(card => card[3] === id);
  const alias = /^row-([1-9][0-9]*)-([0-9a-f]{12})$/.exec(id);
  if (index !== -1 || !alias) return index;
  // The route may have acquired its first diagram since a table row was shared.
  const matches = [];
  for (let i = 0; i < cards.length; i++) {
    if (cards[i][0] !== Number(alias[1])) continue;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cards[i][1])));
    const tag = [...digest.slice(0,6)].map(b => b.toString(16).padStart(2,"0")).join("");
    if (tag === alias[2]) matches.push(i);
  }
  return matches.length === 1 ? matches[0] : -1;
}

export function repeatedNumberNotice(numbers) {
  const printed = numbers.join(t("、", ", "));
  return t(`官方路線圖重複使用站號 ${printed}。請依站名或地址辨識站點，行車先後順序尚未確認。`,
    `The Ministry diagram uses ${numbers.length === 1 ? "stop number" : "stop numbers"} ${printed} more than once. Use the stop name or address. Travel order is unconfirmed.`);
}

export function publishedTimeScope(info) {
  if (info?.visit_kind === "segment") return t("整段路線的班表時間", "Timetable time for this street segment");
  if (info?.visit_kind === "locality") return t("此社區的班表時間", "Timetable time for this locality");
  return "";
}

const dayNames = "一二三四五六日";
const timeRange = /^((?:[01][0-9]|2[0-3]):[0-5][0-9])(?:\s*[-~～–]\s*((?:[01][0-9]|2[0-3]):[0-5][0-9]))?$/;

export function ministryMaterialWindow(entry, day) {
  if (!entry?.days?.includes(day)) return null;
  const note = entry.time.trim();
  const simple = timeRange.exec(note);
  if (simple) return !simple[2] || simple[2] >= simple[1] ? [simple[1], simple[2] || simple[1]] : null;
  // Common publisher format with a separate clock for each weekday.
  const parts = [...note.matchAll(/星期([一二三四五六日])\s*[:：]?\s*((?:[01][0-9]|2[0-3]):[0-5][0-9])/gu)];
  if (parts.map(p => p[0]).join("").replace(/\s/g, "") !== note.replace(/\s/g, "")) return null;
  const match = parts.filter(p => p[1] === dayNames[day - 1]);
  return match.length === 1 ? [match[0][2], match[0][2]] : null;
}

function printedTime(value) {
  if (!value) return t("未列此類別專屬時間", "No material-specific time listed");
  const english = value.replace(/星期([一二三四五六日]+)/gu, (_, labels) =>
    [...labels].map(day => weekdayLabel(1 + dayNames.indexOf(day))).join(", ") + " ")
    .replace(/、/g, ", ").replace(/定點回收/g, "Fixed-site recycling").replace(/\s+/gu, " ").trim();
  return t(value, english);
}

function materialTable(daysByMaterial, details, stream) {
  const keys = stream ? [stream] : Object.keys(daysByMaterial);
  return `<table ${details ? "data-published-materials" : "data-published-days"}><thead><tr><th scope="col">${t("收運類型", "Material")}</th>
    <th scope="col">${t("收運日", "Collection days")}</th>${details ? `<th scope="col">${t("班表原列時間", "Published time")}</th>` : ""}</tr></thead>
    <tbody>${keys.map(key => {
      const published = daysByMaterial[key];
      const days = !Array.isArray(published) ? t("未列", "Unlisted") : published.length ?
        published.map(weekdayLabel).join(t("、", ", ")) : t("無", "None");
      const clock = details ? `<td>${esc(printedTime(details[key]?.time))}</td>` : "";
      return `<tr><th scope="row">${wasteLabel(key)}</th><td>${esc(days)}</td>${clock}</tr>`;
    }).join("")}</tbody></table>`;
}

export function showMinistryStop(container, guide, area, selection) {
  let disposed = false, clock, cancelJunction, junctionMap;
  container.onclick = null;
  const {stop, date, days} = selection;
  const selectedMaterial = selection.stream === "garbage" ? "general" : selection.stream;
  const stream = ["general", "food", "recycling"].includes(selectedMaterial) ? selectedMaterial : "";
  const back = `<a href="${esc(route("trucks", {area:area.id, district:selection.district, date, stream, days}))}">${t("返回垃圾車地圖", "Back to truck map")}</a>`;
  container.innerHTML = `<section class="pickup-preview"><p>${back}</p><p role="status">${t("載入站點班表…", "Loading stop timetable…")}</p></section>`;
  const panel = container.firstElementChild;
  async function load() {
    try {
      const parts = /^ministry-([0-9]{1,16})-([0-9]{1,16}|row-[1-9][0-9]{0,8}-[0-9a-f]{12})$/.exec(stop);
      const entries = parts && await loadPlaceSnapshot("ministry-routes-" + area.id);
      if (disposed) return;
      const record = entries?.find(r => r[4] === parts[1]);
      const cards = record?.[6] || [];
      const index = parts ? await selectedCard(cards, parts[2]) : -1;
      if (disposed) return;
      if (index < 0) {
        panel.innerHTML = `<p>${back}</p><p role="status">${t("目前的目錄找不到這個站點。", "This stop is missing from the current directory.")}</p>`;
        return;
      }
      const [district, , code, name, dbid, , , diagramChecked, , table, repeated] = record;
      const directory = guide.ministry_route_directory;
      const diagramUrl = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&dbid=" + dbid;
      const tableUrl = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=" + dbid;
      const [sequence, address, at, card, info = {}] = cards[index];
      const junction = ministryJunction(area, district, cards[index]);
      const link = (id, d = date, material = stream) => ministryVisitUrl(area.id, dbid, id, d, material, days, district);
      const calendar = guide.calendars[area.id];
      const notice = exception(districtCalendar(calendar, district), date) || exception(calendar, date);
      const routeDays = info.material_days;
      const daysByMaterial = info.materials ? Object.fromEntries(
        Object.entries(info.materials).map(([key, entry]) => [key, entry.days])) : routeDays?.days;
      const buttons = daysByMaterial ? ["", "general", "food", "recycling"].map(key =>
        `<a class="button" href="${esc(link(card,date,key))}" ${key === stream ? 'aria-current="true"' : ""}>${key ? wasteLabel(key) : t("全部類型", "All materials")}</a>`).join("") : "";
      const serviceDay = weekday(date);
      const material = info.materials?.[stream];
      const selectedDays = daysByMaterial?.[stream];
      const itemDays = (days || "").split(",").filter(Boolean).map(Number);
      const outsideYear = info.service_year && info.service_year !== Number(date.slice(0, 4));
      const dayMessage = outsideYear
        ? t(`此班表適用於 ${info.service_year} 年，所選年份待確認。`, `This timetable covers ${info.service_year}. Service in the selected year is unconfirmed.`)
        : itemDays.length && !itemDays.includes(serviceDay)
        ? t("所選日期不在這項物品的收運日內。", "This date is outside the pickup days for the selected item.")
        : Array.isArray(selectedDays) && !selectedDays.includes(serviceDay)
          ? t("班表未列所選日期的這類收運。", "This material is outside the published schedule for the selected day.") : "";
      const window = ministryMaterialWindow(material, serviceDay);
      const scopeLabel = publishedTimeScope(info);
      const timeLabel = scopeLabel || (window ? t("所選類別的預定收運時間", "Scheduled time for this material") : table ?
        t("路線班表所列時間", "Time on the route timetable") : t("環境部路線圖所列時間", "Time on the Ministry route diagram"));
      const timeText = window ? [...new Set(window)].join("–") : at || t("未列", "Unlisted");
      const timing = notice ? `<p class="pickup-time"><span>${t("收運異動", "Service change")}</span><strong>${esc(local(notice.note))}</strong><a href="${url(notice.source_url)}">${t("官方公告", "Official notice")}</a></p>` :
        info.prefer_local || info.variants?.length ? `<p>${t("地方班表補充或修正了本站的收運時間或日期，請查看地方班次。", "Check the local pickup preview for revised or qualified times and collection days.")}</p>` :
        (dayMessage ? `<p>${dayMessage}</p>` :
        `<p class="pickup-time"><span>${timeLabel}</span><strong>${esc(timeText)}</strong><span data-ministry-countdown hidden></span></p>`) +
        (daysByMaterial ? `<div class="pickup-materials">${buttons}</div>${materialTable(daysByMaterial, info.materials, stream)}` :
          `<p class="meta" data-diagram-only>${table ? t("請至官方路線班表確認所選日期的收運類型。", "Check the official route timetable for materials collected on the selected day.") : t("路線圖列有站號與時間。本站尚未核對這一站各類垃圾的收運日，請至官方站點班表確認所選日期。", "The diagram shows the published stop number and time. Material-specific collection days are unverified here. Check the official stop timetable for service on the selected date.")}</p>`);
      const operator = area.operator_services?.find(s => s.districts.includes(district));
      const tracker = operator?.url || area.tracker_url;
      const trackerLabel = operator ? t(operator.zh, operator.en) : t("地方清運查詢", "Local collection lookup");
      const localLink = (id, label) => `<a class="button" data-local-pickup href="${esc(route("trucks", {area:area.id, stop:id, date, stream, days, district}))}">${esc(label)}</a>`;
      const localLabel = t("查看地方班次", "Open the local pickup preview");
      const localVisits = info.variants ? info.variants.map(v => localLink(v.id,
        [localLabel, [...new Set([v.time, v.end].filter(Boolean))].join("–")].filter(Boolean).join(" · "))).join(" ") :
        info.local ? localLink(info.local,localLabel) : "";
      const orderKnown = !repeated && info.route_order_known !== false;
      const neighbours = !orderKnown ? [] : [[cards[index - 1],t("上一個表列站點", "Previous listed stop")],[cards[index + 1],t("下一個表列站點", "Next listed stop")]]
        .filter(([c]) => c).map(([c,label]) => `<a href="${esc(link(c[3]))}">${label} · ${c[0]} · ${esc(c[1])}</a>`);
      panel.innerHTML = `<div class="pickup-nav">${back}<button data-copy-pickup>${t("複製班次連結", "Copy pickup link")}</button></div><div data-share-feedback role="status"></div>
        <header><span class="eyebrow">${esc(areaName(area))} · ${esc(district)}</span><h1>${esc(address)}</h1><p>${esc(name || code)} · ${esc(code)} · ${t(`第 ${sequence} 站`, `Stop ${sequence}`)}</p></header>
        ${repeated ? `<p class="meta" data-repeated-numbers>${esc(repeatedNumberNotice(repeated))}</p>` : ""}
        ${!repeated && !orderKnown ? `<p class="meta">${t("此班次的行車先後順序尚未確認。", "Travel order is unconfirmed for this run.")}</p>` : ""}
        <label>${t("收運日期（臺灣時間）", "Service date (Taiwan time)")} <input data-preview-date type="date" value="${esc(date)}"></label> ${weekdayLabel(weekday(date))}
        ${timing}
        ${junction ? junctionControl() + `<div class="map pickup-map" hidden aria-label="${t("班表所列路口參考位置", "Published junction reference location")}"></div>` : ""}
        ${localVisits ? `<p>${localVisits}</p>` : ""}
        <p><a data-ministry-source href="${table ? esc(tableUrl) : ministryStopCard(card)}">${table ? t("官方路線班表", "Official route timetable") : t("本站各類收運官方班表", "Official timetable for this stop")} ↗</a> · <a data-operator-lookup href="${url(tracker)}">${esc(trackerLabel)} ↗</a></p>
        ${!repeated && date === today() && !notice ? pickupTrackerLinks(guide, area, district, tracker) : ""}
        ${neighbours.length ? `<nav aria-label="${t("班表站序", "Timetable stop order")}">${neighbours.join(" · ")}</nav>` : ""}
        <p class="source-line">${t("環境部及地方清潔隊", "Ministry of Environment and local cleaning teams")} ·
          ${table ? t("路線班表核對日期", "Route timetable checked") : `<a data-diagram-source href="${esc(diagramUrl)}">${t("官方路線圖", "Official route diagram")}</a> · ${t("路線圖核對日期", "Route diagram checked")}`} <time>${esc(diagramChecked || directory.stop_cards_reviewed)}</time>
          ${table && table.pages < table.total_pages ? t(` · 已收錄 ${table.total_pages} 頁中的 ${table.pages} 頁`, ` · ${table.pages} of ${table.total_pages} timetable pages available here`) : ""}
          ${info.materials ? ` · ${t("各類收運班表核對日期", "Material timetable checked")} <time>${esc(info.materials_reviewed || directory.stop_cards_reviewed)}</time>` :
            routeDays && !table ? ` · <a data-material-days-source href="${url(routeDays.source)}">${t("各類收運日來源", "Source for collection days")}</a>
              ${t("核對日期", "checked")} <time>${esc(routeDays.checked)}</time>` : ""} ·
          <a href="${url(directory.terms)}">CC BY 4.0</a></p>`;
      const countdown = panel.querySelector("[data-ministry-countdown]");
      if (orderKnown && !scopeLabel && countdown && window && date === today()) {
        const update = () => {
          const minutes = Math.floor((Date.now() - Date.parse(date + "T00:00:00+08:00")) / 60000);
          const text = today() === date ? relativeWindow(window[0], window[1], minutes) : "";
          countdown.hidden = !text;
          countdown.textContent = text;
        };
        update();
        clock = setInterval(update, 15000);
      }
      if (junction) cancelJunction = bindJunctionLookup(panel, area, junction, junction.streets, (point, label) => {
        if (!globalThis.L) return;
        junctionMap = createPickupMap(panel.querySelector(".pickup-map"));
        markPickupJunction(junctionMap, point, label);
      });
      bindPickupShare(panel, link(card));
      panel.querySelector("[data-preview-date]").onchange = event => {
        if (event.target.validity.valid && event.target.value) location.hash = link(card, event.target.value);
      };
    } catch {
      if (disposed) return;
      panel.innerHTML = `<p>${back}</p><p role="status">${t("無法載入站點班表。", "The stop timetable could not be loaded.")}</p><button>${t("重試", "Retry")}</button>`;
      panel.querySelector("button").onclick = load;
    }
  }
  void load();
  return () => { disposed = true; clearInterval(clock); cancelJunction?.(); junctionMap?.remove(); };
}
