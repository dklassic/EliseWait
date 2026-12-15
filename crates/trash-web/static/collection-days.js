import { districtsForArea } from "./location-boundaries.js";
import { exception, offsetDate, weekday } from "./common.js";

export function districtCalendar(calendar, district) {
  return calendar?.district?.find(entry => entry.name === district);
}

export function districtNames(calendar, routes) {
  const entries = Object.keys(routes?.districts || {}).map(name => [name, routes.district_names?.[name] || name]);
  for (const entry of calendar?.district || []) entries.push([entry.name, entry.name_en]);
  return { ...districtsForArea(calendar?.area), ...Object.fromEntries(entries) };
}

// The browser supplies its validated edition's WASM reader. The reminder
// Worker and the self-hosted timetable helper continue using the JS entry point.
let sharedAgenda;
export function useSharedAgenda(resolve) {
  sharedAgenda = resolve;
}

export function dayPlan(calendar, routes, district, date) {
  const shared = sharedAgenda?.(calendar, routes, district, date);
  if (shared) return shared;
  let plan = resolvePlan(calendar, routes, district, weekday(date), date);
  const local = districtCalendar(calendar, district);
  const included = district ? (local ? [local] : []) : calendar?.district || [];
  if (!district && !exception(calendar, date)) {
    const changes = included.map(entry => exception(entry, date)).filter(Boolean);
    if (changes.length) plan = {status: "special", streams: [], groups: [], source: changes[0].source_url,
      sources: [...new Set(changes.map(c => c.source_url))], note: {
        "zh-Hant-TW": "部分鄉鎮市區調整班次，請選所在地確認。",
        en: "Some districts have service changes. Choose your district for its timetable."}};
  }
  const events = [calendar, ...included].flatMap(entry => (entry?.event || [])
    .filter(event => event.dates.includes(date)).map(event => ({...event, district: entry.name, district_en: entry.name_en})));
  if (events.length) plan.events = events;
  return plan;
}

export function weeklyPlan(calendar, routes, district, day) {
  return resolvePlan(calendar, routes, district, day);
}

function resolvePlan(calendar, routes, district, day, date) {
  const local = districtCalendar(calendar, district);
  // A local holiday notice takes precedence over a general city notice.
  const notice = date && (exception(local, date) || exception(calendar, date));
  if (notice) {
    return { status: notice.status, streams: [], groups: [], note: notice.note, source: notice.source_url };
  }

  if (routes) {
    const week = district
      ? Object.hasOwn(routes.districts, district) && routes.districts[district]
      : routes.weekdays;
    const streams = week && week[day - 1];
    if (Array.isArray(streams)) {
      if (routes.known_streams) {
        const published = resolvePlan(calendar, undefined, district, day, date);
        const additional = published.streams.filter(stream => !routes.known_streams.includes(stream));
        const combined = [...streams, ...additional];
        const status = combined.length ? "scheduled" : published.status === "off" ? "off" : "unknown";
        const groups = combined.includes("recycling") ? published.groups : [];
        const sources = additional.length || groups.length ? [published.source, ...(published.sources || [])].filter(Boolean) : [];
        return {status, streams: [...new Set(combined)], groups, routeBased: true, source: routes.source_url, sources,
          scope: published.scope || calendar?.scope};
      }
      return { status: streams.length ? "scheduled" : "off", streams, groups: [], source: routes.source_url, routeBased: true };
    }
  }
  const timetable = local || calendar;
  const unknown = { status: "unknown", streams: [], groups: [] };
  if (!timetable) return unknown;
  if (!timetable.weekdays) {
    // A township sample can prove availability there. Silence from other townships cannot prove a day off.
    if (!district && calendar.district?.length) {
      const available = new Set();
      const sources = new Set();
      for (const entry of calendar.district) {
        const plan = resolvePlan(calendar, undefined, entry.name, day, date);
        if (plan.status !== "scheduled") continue;
        plan.streams.forEach(stream => available.add(stream));
        sources.add(plan.source);
      }
      if (available.size) return {status: "scheduled", streams: [...available], groups: [], routeBased: true,
        source: calendar.source_url, sources: [...sources], scope: calendar.scope};
    }
    return {...unknown, source: timetable.source_url, scope: timetable.scope};
  }
  const scheduled = timetable.weekdays.includes(day);
  const service = timetable.weekday_service?.find(entry => entry.days.includes(day));
  if (date && service && ((service.effective_from && date < service.effective_from) ||
      (service.effective_to && date > service.effective_to))) return {...unknown, source: service.source_url};
  const streams = scheduled ? service?.streams || timetable.streams : [];
  const groups = streams.includes("recycling")
    ? (timetable.recycling_group || []).filter(group => group.days.includes(day)) : [];
  const status = scheduled ? "scheduled" : timetable.partial_week ? "unknown" : "off";
  const plan = { status, streams, groups, source: service?.source_url || timetable.source_url };
  const extra = [...(timetable.sources || []), ...(service?.sources || [])];
  if (service && timetable.source_url !== service.source_url) extra.push(timetable.source_url);
  if (extra.length) plan.sources = extra;
  if (timetable.route_dependent) plan.routeBased = true;
  if (service?.scope || timetable.scope) plan.scope = service?.scope || timetable.scope;
  return plan;
}

// Work in civil dates. A month-end anniversary clamps to the target month's last day.
export function calendarRange(start) {
  const [year, month, day] = start.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + 2, 0));
  last.setUTCDate(Math.min(day, last.getUTCDate()));
  return { start, end: last.toISOString().slice(0, 10) };
}

export function selectedDate(date, { start, end }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < start || date >= end) return start;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : start;
}

export function calendarMonths({ start, end }) {
  const months = [];
  for (let date = start; date < end; date = offsetDate(date, 1)) {
    const month = date.slice(0, 7);
    if (months.at(-1)?.month !== month) months.push({ month, dates: [] });
    months.at(-1).dates.push(date);
  }
  return months;
}
