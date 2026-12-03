import { wasteText, wasteLabel } from "./waste-types.js";
import {
  $, areaName, esc, icon, local, offsetDate, readRoute, route, saveLocal, state, t, today, url,
} from "./common.js";
import { calendarMonths, calendarRange, dayPlan, districtCalendar, districtNames, selectedDate } from "./collection-days.js";
import { collectionEvents, districtSelector } from "./home.js";
import { sourceDates, sourceTitle } from "./provenance.js";

const civil = date => new Date(date + "T12:00:00+08:00");
const agendaRoute = (district, date) => route("schedule", {district, date});

function statusText(plan) {
  switch (plan.status) {
    case "scheduled": return plan.routeBased ? t("部分站點收運", "Pickup at some stops") : t("例行收運", "Scheduled pickup");
    case "off": return plan.routeBased ? t("沒有排定收運的站點", "No stops scheduled") : t("無例行收運", "No regular pickup");
    case "special": return t("班次調整", "Service change");
    case "suspended": return t("暫停收運", "Collection suspended");
    default: return t("班表待確認", "Schedule unverified");
  }
}

function scopeText(calendar, routes) {
  if (routes?.known_streams && calendar?.scope) return local(calendar.scope);
  if (routes) return t("項目依站點而異，請查所在站點的班表。", "Materials vary across stops. Check your stop’s timetable.");
  if (calendar?.scope) return local(calendar.scope);
  if (!calendar) return t("此地的每日班表尚待確認。", "Daily timetable unverified.");
  return t("市府沿線收運班表", "City curbside collection");
}

function reference(href, label) {
  return `<li><a class="agenda-source" href="${url(href)}">${wasteText(label)} ↗</a>${sourceDates(href)}</li>`;
}

function timetableSources(source, groups, calendar, district) {
  const links = new Map([[source, t("官方收運班表", "Official timetable")]]);
  if (calendar?.source_url && calendar.source_url !== source) links.set(calendar.source_url, sourceTitle(calendar.source_url));
  const timetableLinks = [...(calendar?.sources || []), ...(calendar?.weekday_service || [])
    .flatMap(service => [service.source_url, ...(service.sources || [])])];
  for (const href of timetableLinks) if (href && !links.has(href)) links.set(href, sourceTitle(href));
  if (!district) for (const entry of calendar?.district || []) links.set(entry.source_url, state.lang === "en" ? entry.name_en : entry.name);
  for (const group of groups) {
    if (!links.has(group.source_url)) links.set(group.source_url, t("回收分類日", "Recycling days"));
  }
  const examples = groups.filter(group => local(group.examples)).map(group =>
    `<li><strong>${wasteLabel("recycling", local(group.name))}</strong> · ${wasteText(local(group.examples))}</li>`).join("");
  return `<details class="agenda-evidence"><summary>${t("班表來源", "Timetable sources")}</summary>
    ${examples ? `<ul class="agenda-examples">${examples}</ul>` : ""}
    <ul class="agenda-sources">${[...links].map(([href, label]) => reference(href, label)).join("")}</ul></details>`;
}

function dayRow(date, plan, {area, calendar, baseSource, selected, start, district, full, weekday}) {
  const day = civil(date);
  const name = full.format(day);
  const selectedRow = date === selected ? ' data-selected="true"' : "";
  const currentDate = date === start ? ' aria-current="date"' : "";
  const dayScope = local(plan.scope);
  const localNote = local(plan.note) || (dayScope !== local(calendar?.scope) ? dayScope : "");
  const streams = ["garbage", "food", "recycling"].filter(key => plan.streams.includes(key));
  const materials = streams.map(key => {
    const stream = key === "garbage" ? "general" : key;
    return `<li data-stream="${key}">${wasteLabel(stream)}</li>`;
  }).join("");
  const groups = plan.groups.map(group => `<li>${wasteLabel("recycling", local(group.name))}</li>`).join("");
  const daySource = plan.source && (plan.note || plan.source !== baseSource)
    ? `<details class="agenda-evidence"><summary>${t("當日來源", "Day’s source")}</summary>
      <ul class="agenda-sources">${reference(plan.source, plan.note ? t("收運公告", "Service notice") : t("站點班表", "Stop timetable"))}</ul></details>` : "";
  const tracker = area.schedule
    ? `<a class="agenda-stops" href="${esc(route("trucks", {district, date}))}">${t("查當日站點", "Check stops")} ${icon("arrow")}</a>`
    : "";
  return `<li id="agenda-${date}" class="agenda-day" data-date="${date}" data-status="${plan.status}"${selectedRow}>
    <h3><a class="agenda-date" href="${esc(agendaRoute(district, date))}" data-agenda-date="${date}" aria-label="${esc(name)}">
      <time datetime="${date}"${currentDate}><span class="agenda-day-number">${Number(date.slice(-2))}</span>
      <span class="agenda-weekday">${esc(weekday.format(day))}</span></time></a>
      ${date === start ? `<span class="agenda-today">${t("今天", "Today")}</span>` : ""}</h3>
    <div class="agenda-day-body">
      <p class="agenda-status">${esc(statusText(plan))}</p>
      ${materials ? `<ul class="agenda-streams" aria-label="${t("收運項目", "Collection materials")}">${materials}</ul>` : ""}
      ${groups ? `<ul class="agenda-groups" aria-label="${t("回收分類", "Recycling groups")}">${groups}</ul>` : ""}
      ${collectionEvents(plan)}
      ${localNote ? `<p class="agenda-note">${wasteText(localNote)}</p>` : ""}
      ${tracker || daySource ? `<div class="agenda-actions">${tracker}${daySource}</div>` : ""}
    </div></li>`;
}

export function renderSchedule(guide, area, focusDistrict = false) {
  const page = $("schedule-page");
  const range = calendarRange(today());
  const months = calendarMonths(range);
  const calendar = guide.calendars[area.id];
  const routes = guide.daily_routes?.[area.id];
  const selected = selectedDate(state.date, range);
  const names = districtNames(calendar, routes);
  const district = Object.hasOwn(names, state.district) ? state.district : "";
  const activeCalendar = districtCalendar(calendar, district) || calendar;
  const requested = readRoute().params.get("date");
  if (state.date !== selected || state.district !== district || (requested !== null && requested !== selected)) {
    state.date = selected;
    state.district = district;
    history.replaceState(null, "", agendaRoute(district, selected));
  }

  const format = options => new Intl.DateTimeFormat(state.lang, {timeZone: "Asia/Taipei", ...options});
  const monthName = format({year: "numeric", month: "long"});
  const shortMonth = format({month: "short", year: "numeric"});
  const rangeFormat = format({year: "numeric", month: "short", day: "numeric"});
  const baseSource = routes?.source_url || activeCalendar?.source_url;
  const context = {area, calendar: activeCalendar, baseSource, selected, start: range.start, district,
    full: format({dateStyle: "full"}), weekday: format({weekday: "long"})};
  const groups = months.map(({month, dates}) => `<section class="agenda-month" aria-labelledby="month-${month}">
    <h2 id="month-${month}">${esc(monthName.format(civil(dates[0])))}</h2><ol class="agenda-days">
      ${dates.map(date => dayRow(date, dayPlan(calendar, routes, district, date), context)).join("")}
    </ol></section>`).join("");
  const monthsNav = months.map(({dates}) => `<a data-month-jump="${dates[0]}" href="${esc(agendaRoute(district, dates[0]))}">${esc(shortMonth.format(civil(dates[0])))}</a>`).join("");

  page.dataset.start = range.start;
  page.dataset.end = range.end;
  page.dataset.date = selected;
  page.innerHTML = `<div class="schedule-heading">
    <p class="schedule-location"><a href="${esc(route("home", {district}))}">${t("首頁", "Home")}</a> / ${esc(areaName(area))}</p>
    <h1>${t("收運日程", "Collection agenda")}</h1>
    <p class="schedule-range">${esc(rangeFormat.formatRange(civil(range.start), civil(offsetDate(range.end, -1))))} · ${t("臺灣時間", "Taiwan time")}</p>
    <p class="agenda-scope">${wasteText(scopeText(activeCalendar, routes))}
      ${!baseSource ? `<a href="${url(area.tracker_url)}">${t("官方班表", "Official timetable")} ↗</a>${sourceDates(area.tracker_url)}`
        : (activeCalendar?.route_dependent || activeCalendar?.district?.length) && !area.schedule ? `<a href="${url(area.tracker_url)}">${t("查官方站點", "Find official stops")} ↗</a>` : ""}</p>
    ${baseSource ? timetableSources(baseSource, activeCalendar?.recycling_group || [], activeCalendar, district) : ""}
    ${districtSelector(names, "schedule-district")}</div>
    <nav class="agenda-month-jumps" aria-label="${t("跳至月份", "Jump to month")}">${monthsNav}</nav>
    <div class="agenda-months">${groups}</div>`;

  function focusDate(date) {
    const row = $("agenda-" + date);
    if (!row || !page.contains(row) || state.view !== "schedule") return;
    row.querySelector(".agenda-date").focus({preventScroll: true});
    row.scrollIntoView({block: "start"});
  }
  if (focusDistrict) {
    $("schedule-district")?.focus({preventScroll: true});
  } else if (requested === selected) {
    const linkedDay = $("agenda-" + selected);
    requestAnimationFrame(() => { if (linkedDay.isConnected) focusDate(selected); });
  }

  page.onclick = event => {
    const jump = event.target.closest("[data-month-jump], [data-agenda-date]");
    if (!jump || jump.hash !== location.hash || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    focusDate(jump.dataset.monthJump || jump.dataset.agendaDate);
  };
  const picker = $("schedule-district");
  if (picker) picker.onchange = () => {
    saveLocal("home-district-" + state.area, picker.value);
    state.district = picker.value;
    history.pushState(null, "", agendaRoute(picker.value, selected));
    renderSchedule(guide, area, true);
  };
}
