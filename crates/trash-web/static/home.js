import { materialOrder, wasteText, wasteLabel } from "./waste-types.js";
import {
  $,
  areaName,
  readRoute,
  esc,
  icon,
  local,
  offsetDate,
  route,
  state,
  t,
  url,
} from "./common.js";

import { sourceDates, sourceTitle } from "./provenance.js";
import { renderHomeNearby } from "./home-nearby.js";
import { savedHomePoint } from "./home-location.js";
import { dayPlan } from "./collection-days.js";
import { districtsForArea } from "./location-boundaries.js";
import { readSavedStops } from "./stop-schedules.js";

export function districtSelector(names, id) {
  if (!Object.keys(names).length) return "";
  const districts = Object.keys(names).sort((a, b) =>
    a.localeCompare(b, "zh-Hant-TW"),
  );
  return `<label class="home-district">${t("行政區", "District")}
       <select id="${esc(id)}"><option value="">${t("全部地區", "All districts")}</option>${districts
         .map(
           (name) =>
             `<option value="${esc(name)}"${name === state.district ? " selected" : ""}>${esc(state.lang === "en" && names[name] !== name ? names[name] + " · " + name : name)}</option>`,
         )
         .join("")}</select></label>`;
}
function agenda(plan, area) {
  if (plan.status === "scheduled") {
    const materials = materialOrder.filter(stream => plan.streams.includes(stream));
    const groups = plan.groups.map(group => `<li><strong>${wasteLabel("recycling", local(group.name))}</strong>
      <p>${wasteText(local(group.examples))}</p></li>`);
    return `<h2>${t("今日收運", "Today’s collection")}</h2>
      ${plan.routeBased || plan.scope ? `<p class="home-scope">${wasteText(local(plan.scope) || t("部分站點收運，請查站點班表。", "Pickup at some stops. Check your stop’s timetable."))}</p>` : ""}
      <ul class="collection-materials">${materials.map(stream => `<li data-stream="${stream}">${wasteLabel(stream)}</li>`).join("")}</ul>
      ${groups.length ? `<details ${matchMedia("(min-width: 44rem)").matches ? "open" : ""}><summary>${t("今日回收範例", "Recycling examples")}</summary><ul class="material-examples">${groups.join("")}</ul></details>` : ""}`;
  }
  const place = t(area.name_zh + state.district,
    [districtsForArea(area.id)[state.district] || state.district, area.name_en].filter(Boolean).join(", "));
  const headings = {
    off: plan.routeBased
      ? t(`${place}今天沒有排定沿線收運站點`, `No curbside stops scheduled today in ${place}`)
      : t(`${place}今天沒有例行沿線收運`, `No regular curbside pickup today in ${place}`),
    special: t("今日調整收運", "Special collection schedule"),
    suspended: t("今日暫停沿線收運", "Curbside collection suspended"),
    unknown: t("今日收運項目待確認", "Today’s pickups are unverified"),
  };
  const message = local(plan.note || plan.scope);
  return `<div class="home-notice"><h2>${esc(headings[plan.status])}</h2>${message ? `<p>${wasteText(message)}</p>` : ""}</div>`;
}
function serviceCards(date) {
  const services = [
    {
      view: "guide",
      i: "guide",
      title: t("垃圾分類指南", "Sorting guide"),
    },
    {
      view: "trucks",
      i: "pin",
      title: t("站點與回收箱查詢", "Find stops & bins"),
    },
    {
      view: "bulky",
      i: "bulky",
      title: t("大型廢棄物", "Bulky waste pickup"),
    },
  ];
  return services
    .map(({ view, i, title }) => {
      const context = { district: state.district };
      if (view === "trucks") context.date = date;
      return `<a class="home-service" ${i === "bulky" ? 'data-waste-type="bulky"' : ""} href="${esc(route(view, context))}"><span class="home-service-icons"><span class="symbol service-${i}">${icon(i)}</span>${icon("arrow")}</span><strong>${title}</strong></a>`;
    })
    .join("");
}
export function collectionEvents(plan) {
  if (!plan.events?.length) return "";
  return `<ul class="collection-events">${plan.events.map(event => `<li>${event.district && !state.district ? esc(state.lang === "en" ? event.district_en : event.district) + " · " : ""}${wasteText(local(event.note))} <a href="${url(event.source_url)}">${t("公告", "Notice")} ↗</a></li>`).join("")}</ul>`;
}
function upcomingDays(guide, area, date) {
  const label = new Intl.DateTimeFormat(state.lang, {timeZone: "Asia/Taipei", weekday: "short", month: "short", day: "numeric"});
  const days = [1, 2].map(offset => {
    const next = offsetDate(date, offset);
    const plan = dayPlan(guide.calendars[area.id], guide.daily_routes?.[area.id], state.district, next);
    const materials = materialOrder.filter(key => plan.streams.includes(key));
    const description = plan.status === "scheduled" && !plan.routeBased && !plan.scope && materials.length
      ? materials.map(key => wasteLabel(key)).join(" ") : esc(dayStatus(plan));
    return `<a href="${esc(route("schedule", {district: state.district, date: next}))}">
      <time datetime="${next}">${esc(label.format(new Date(next + "T12:00:00+08:00")))}</time>
      <span>${description}</span>${icon("arrow")}</a>`;
  });
  return `<nav class="home-upcoming" aria-label="${t("接下來兩天", "Next two days")}">
    <h3>${t("接下來兩天", "Next two days")}</h3>${days.join("")}</nav>`;
}
function dailySummary(plan, area, setup, upcoming) {
  const source = plan.source || area.tracker_url;
  const sourceLabel =
    plan.status === "unknown"
      ? t("查官方班表 ↗", "Official timetable ↗")
      : ["special", "suspended"].includes(plan.status)
        ? t("市府收運公告 ↗", "Official service notice ↗")
        : t("收運班表 ↗", "Collection schedule ↗");
  const extraSources = new Set([...(plan.sources || []), ...plan.groups.map(group => group.source_url)]);
  extraSources.delete(source);
  const urgentSource = ["unknown", "special", "suspended"].includes(plan.status);
  const sourceLink = `<a id="home-source" href="${url(source)}">${sourceLabel}</a>`;
  return `<section id="home-today" class="home-agenda" data-status="${plan.status}">
       ${agenda(plan, area)}${collectionEvents(plan)}
       ${urgentSource ? sourceLink : ""}
       ${setup}
       <details><summary>${t("資料來源", "Sources")}</summary>
       <div class="home-sources"><div>${urgentSource ? "" : sourceLink}${sourceDates(source)}</div>
       ${[...extraSources].map(href => `<div><a href="${url(href)}">${wasteText(sourceTitle(href))} ↗</a>${sourceDates(href)}</div>`).join("")}
       </div></details>
       ${plan.routeBased && !area.schedule ? `<a href="${url(area.tracker_url)}">${t("查官方站點 ↗", "Find a stop ↗")}</a>` : ""}
       ${upcoming}
     </section>`;
}

export function renderHome(guide, area, date) {
  const point = savedHomePoint(area.id);
  const showPickups = point || area.schedule_source || area.facilities_source || readSavedStops().size > 0;
  const full = Boolean(point && readRoute().params.get("pickups") === "all");
  const dayText = new Intl.DateTimeFormat(state.lang, {timeZone: "Asia/Taipei", weekday: "short", day: "numeric", month: "short"})
    .format(new Date(date + "T12:00:00+08:00"));
  const district = state.lang === "en" ? districtsForArea(area.id)[state.district] || state.district : state.district;
  const scope = [areaName(area), district].filter(Boolean).join(" · ");
  const context = {district: state.district};
  const pointLink = `<a id="home-point-open" class="${point ? "home-point-link" : "button primary"}" href="${esc(route("home", {...context, location: "pin", pickups: full ? "all" : ""}))}">
    ${icon("pin")}${point ? t("變更住家位置", "Change home location") : t("設定住家位置", "Set home location")}</a>`;
  const setup = point ? "" : `<div class="home-setup">
    <h2>${t("找到下一班", "Find your next pickup")}</h2>
    <p>${t("設定住家位置，查看附近班次與步行時間。", "See pickups and walking times near home.")}</p>
    ${pointLink}
    <a href="${esc(route("trucks", {...context, date}))}">${t("依行政區找站點", "Browse stops by district")} ${icon("arrow")}</a>
  </div>`;
  const nearby = showPickups ? `<div class="home-nearby">
    ${full ? "" : `<h2 id="home-nearby-heading" tabindex="-1" aria-live="polite">${t("下一個收運站點", "Next pickup stop")}</h2>`}
    <div id="home-nearby-results"></div></div>` : "";
  const plan = full ? null : dayPlan(guide.calendars[area.id], guide.daily_routes?.[area.id], state.district, date);
  const summary = full ? "" : dailySummary(plan, area, setup, point ? upcomingDays(guide, area, date) : "");
  $("home-page").innerHTML = `<section class="home-board" aria-labelledby="home-title">
     <header class="home-mast">
       <h1 id="home-title" tabindex="-1">${full ? t("今日全部收運站點", "All pickup stops today") : esc(scope)}</h1>
       <time id="home-date" datetime="${date}">${icon("calendar")} ${esc(dayText)}</time>
     </header>
     <p id="home-offline" role="status" ${navigator.onLine ? "hidden" : ""}>${t("離線中，僅顯示已下載的班表。", "Offline. Only downloaded timetables are available.")} <a href="${url(area.tracker_url)}">${t("官方班表", "Official timetable")} ↗</a></p>
     ${full ? `<a id="nearby-back" href="${esc(route("home", context))}">${t("返回今日收運", "Back to today’s collection")}</a>${nearby}` :
       `<div class="home-overview" data-status="${plan.status}">${point && plan.status === "scheduled" ? nearby + summary : summary + nearby}</div>`}
     <div class="home-mast-actions">
       ${point ? pointLink : ""}
       <a id="home-reminders-link" href="${esc(route("reminders", context))}">${icon("bell")}${t("收運提醒", "Pickup reminders")}</a>
       <a id="home-saved-stops-link" href="${esc(route("saved-stops", context))}">${icon("star")}${t("已收藏站點", "Saved stops")}</a>
     </div>
     </section>
     <nav class="home-links" aria-label="${t("清運服務", "Local services")}">
       <div id="home-services">${serviceCards(date)}</div></nav>`;
  if (showPickups) renderHomeNearby($("home-nearby-results"), guide, area, date, point, full);
}

export function dayStatus(plan) {
  switch (plan.status) {
    case "scheduled": return plan.routeBased ? t("部分站點收運", "Pickup at some stops") : t("例行收運", "Scheduled pickup");
    case "off": return plan.routeBased ? t("沒有排定收運的站點", "No stops scheduled") : t("無例行收運", "No regular pickup");
    case "special": return t("班次調整", "Service change");
    case "suspended": return t("暫停收運", "Collection suspended");
    default: return t("班表待確認", "Schedule unverified");
  }
}
