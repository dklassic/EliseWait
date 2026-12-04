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

function materialTable(materials, stream) {
  const keys = stream ? [stream].filter(key => Object.hasOwn(materials, key)) : Object.keys(materials);
  return `<table data-published-materials><thead><tr><th>${t("收運類型", "Material")}</th>
    <th>${t("收運日", "Collection days")}</th><th>${t("班表原列時間", "Published time")}</th></tr></thead>
    <tbody>${keys.map(key => {
      const entry = materials[key];
      const days = entry.days === null ? t("未列", "Unlisted") : entry.days.length ?
        entry.days.map(weekdayLabel).join(t("、", ", ")) : t("無", "None");
      return `<tr><th scope="row">${wasteLabel(key)}</th><td>${esc(days)}</td><td>${esc(printedTime(entry.time))}</td></tr>`;
    }).join("")}</tbody></table>`;
}

export function showMinistryStop(container, guide, area, selection) {
  let disposed = false, clock;
  container.onclick = null;
  const {stop, date, days} = selection;
  const selectedMaterial = selection.stream === "garbage" ? "general" : selection.stream;
  const stream = ["general", "food", "recycling"].includes(selectedMaterial) ? selectedMaterial : "";
  const back = `<a href="${esc(route("trucks", {area:area.id, district:selection.district, date, stream, days}))}">${t("返回垃圾車地圖", "Back to truck map")}</a>`;
  container.innerHTML = `<section class="pickup-preview"><p>${back}</p><p role="status">${t("載入站點班表…", "Loading stop timetable…")}</p></section>`;
  const panel = container.firstElementChild;
  async function load() {
    try {
      const parts = /^ministry-([0-9]{1,16})-([0-9]{1,16})$/.exec(stop);
      const entries = parts && await loadPlaceSnapshot("ministry-routes-" + area.id);
      if (disposed) return;
      const record = entries?.find(r => r[4] === parts[1]);
      const cards = record?.[6] || [];
      const index = cards.findIndex(c => c[3] === parts[2]);
      if (index < 0) {
        panel.innerHTML = `<p>${back}</p><p role="status">${t("目前的目錄找不到這個站點。", "This stop is missing from the current directory.")}</p>`;
        return;
      }
      const [district, , code, name, dbid] = record;
      const [sequence, address, at, card, info = {}] = cards[index];
      const link = (id, d = date, material = stream) => ministryVisitUrl(area.id, dbid, id, d, material, days, district);
      const calendar = guide.calendars[area.id];
      const notice = exception(districtCalendar(calendar, district), date) || exception(calendar, date);
      const buttons = info.materials ? ["", "general", "food", "recycling"].map(key =>
        `<a class="button" href="${esc(link(card,date,key))}" ${key === stream ? 'aria-current="true"' : ""}>${key ? wasteLabel(key) : t("全部類型", "All materials")}</a>`).join("") : "";
      const serviceDay = weekday(date);
      const material = info.materials?.[stream];
      const outsideSchedule = material?.days && !material.days.includes(serviceDay);
      const window = ministryMaterialWindow(material, serviceDay);
      const timeLabel = window ? t("所選類別的預定收運時間", "Scheduled time for this material") : t("環境部路線圖所列時間", "Time on the Ministry route diagram");
      const timeText = window ? [...new Set(window)].join("–") : at || t("未列", "Unlisted");
      const timing = notice ? `<p class="pickup-time"><span>${t("收運異動", "Service change")}</span><strong>${esc(local(notice.note))}</strong><a href="${url(notice.source_url)}">${t("官方公告", "Official notice")}</a></p>` :
        info.prefer_local ? `<p>${t("此站另有地方主管機關更新或補充的時間，請見地方班表。", "The local timetable has a revised or qualified time for this stop.")}</p>` :
        (outsideSchedule ? `<p>${t("班表未列所選日期的這類收運。", "This material is outside the published schedule for the selected day.")}</p>` :
        `<p class="pickup-time"><span>${timeLabel}</span><strong>${esc(timeText)}</strong><span data-ministry-countdown hidden></span></p>`) +
        (info.materials ? `<div class="pickup-materials">${buttons}</div>${materialTable(info.materials, stream)}` :
          `<p class="meta">${t("各類垃圾的收運日與時間請見本點官方班表。", "Check this stop’s official timetable for material-specific days and times.")}</p>`);
      const operator = area.operator_services?.find(s => s.districts.includes(district));
      const tracker = operator?.url || area.tracker_url;
      const localLink = (id, label) => `<a class="button" data-local-pickup href="${esc(route("trucks", {area:area.id, stop:id, date, stream, days, district}))}">${esc(label)}</a>`;
      const localLabel = t("查看地方班次", "Open the local pickup preview");
      const localVisits = info.variants ? info.variants.map(v => localLink(v.id,
        [localLabel, [...new Set([v.time, v.end].filter(Boolean))].join("–")].filter(Boolean).join(" · "))).join(" ") :
        info.local ? localLink(info.local,localLabel) : "";
      const neighbours = [[cards[index - 1],t("前一個站點", "Previous stop")],[cards[index + 1],t("下一個站點", "Next stop")]]
        .filter(([c]) => c).map(([c,label]) => `<a href="${esc(link(c[3]))}">${label} · ${c[0]} · ${esc(c[1])}</a>`);
      panel.innerHTML = `<div class="pickup-nav">${back}<button data-copy-pickup>${t("複製班次連結", "Copy pickup link")}</button></div><div data-share-feedback role="status"></div>
        <header><span class="eyebrow">${esc(areaName(area))} · ${esc(district)}</span><h1>${esc(address)}</h1><p>${esc(name || code)} · ${esc(code)} · ${t(`第 ${sequence} 站`, `Stop ${sequence}`)}</p></header>
        <label>${t("收運日期（臺灣時間）", "Service date (Taiwan time)")} <input data-preview-date type="date" value="${esc(date)}"></label> ${weekdayLabel(weekday(date))}
        ${timing}
        ${localVisits ? `<p>${localVisits}</p>` : ""}
        <p><a data-ministry-source href="${ministryStopCard(card)}">${t("本站各類收運官方班表", "Official timetable for this stop")} ↗</a> · <a href="${url(tracker)}">${t("地方清運查詢", "Local collection lookup")} ↗</a></p>
        ${date === today() && !notice ? pickupTrackerLinks(guide, area, district, tracker) : ""}
        <nav aria-label="${t("班表站序", "Timetable stop order")}">${neighbours.join(" · ")}</nav>
        <p class="source-line">${t("環境部及地方清潔隊", "Ministry of Environment and local cleaning teams")} · ${esc(guide.ministry_route_directory.stop_cards_reviewed)} · <a href="${url(guide.ministry_route_directory.terms)}">CC BY 4.0</a></p>`;
      const countdown = panel.querySelector("[data-ministry-countdown]");
      if (countdown && window && date === today()) {
        const update = () => {
          const minutes = Math.floor((Date.now() - Date.parse(date + "T00:00:00+08:00")) / 60000);
          const text = today() === date ? relativeWindow(window[0], window[1], minutes) : "";
          countdown.hidden = !text;
          countdown.textContent = text;
        };
        update();
        clock = setInterval(update, 15000);
      }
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
  return () => { disposed = true; clearInterval(clock); };
}
