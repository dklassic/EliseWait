import { pickupServiceLabel, wasteLabel } from "./waste-types.js";
import { dayPlan, calendarRange, districtCalendar, weeklyPlan } from "./collection-days.js";
import { esc, icon, offsetDate, streamName, t, weekday } from "./common.js";

const isoDays = [1, 2, 3, 4, 5, 6, 7];

export function pickupService(rule) {
  if (rule.action_kind !== "pickup") return;
  const service = rule.pickup_stream || rule.stream;
  if (["general", "recycling", "food"].includes(service)) return service;
}

// A route summary is a union of stops. It cannot establish service at a village or address.
export function itemPickupPlan(records, options) {
  const { district, village, condition } = options;
  const subdivision = ["district", "village"].find(
    (key) => !(key === "district" ? district : village) && records.some((row) => row[key]),
  );
  if (subdivision) return { kind: "location", subdivision };
  if (!condition && records.some((row) => row.condition)) return { kind: "condition" };
  if (!records.length) return { kind: "unknown" };
  if (records.length !== 1) return { kind: "ambiguous" };
  const rule = records[0];
  if (rule.action_kind === "components") {
    const steps = rule.steps.map(step => ({
      ...step,
      plan: handoffPlan({ ...step, days: rule.days, effective_to: rule.effective_to }, options),
    }));
    return { kind: "components", steps };
  }
  return handoffPlan(rule, options);
}

function handoffPlan(rule, { date, calendar, routes, district, village, nextRuleChange }) {
  if (rule.action_kind === "consult" && rule.catalog_relation === "evidence-only" && !rule.guide_choice)
    return { kind: "consult", evidenceOnly: true };
  if (rule.action_kind === "consult" && (rule.official_status || rule.catalog && rule.official_category)) return { kind: "consult", publishedHandoff: true };
  if (rule.action_kind !== "pickup") return { kind: rule.action_kind };

  const service = pickupService(rule);
  if (!service) return { kind: "unknown" };
  const stream = service === "general" ? "garbage" : service;
  const fallback = kind => ({ kind, pickupStream: rule.pickup_stream });
  const township = districtCalendar(calendar, district);
  const timetable = township || calendar;
  const routeBased = !!routes || timetable?.route_dependent || (!district && !!calendar?.district?.length);
  const hasDistrict = !!township || (routes && district && Object.hasOwn(routes.districts, district));
  if (routeBased && (village || (district && !hasDistrict))) return fallback("stop");

  // Match the item's own days first. Flat paper, paper packaging and batteries can
  // all share the recycling truck but have different handoff days in the same city.
  const publishedDays = rule.days || [];
  if (stream === "recycling" && timetable?.recycling_group?.length && !publishedDays.length) {
    return fallback("unknown");
  }
  const days = isoDays.filter((day) => {
    if (publishedDays.length && !publishedDays.includes(day)) return false;
    if (routes || calendar) return weeklyPlan(calendar, routes, district, day).streams.includes(stream);
    return publishedDays.includes(day);
  });
  if (!days.length) return fallback(routeBased ? "stop" : "unknown");

  const current = dayPlan(calendar, routes, district, date);
  const notice = ["special", "suspended"].includes(current.status) ? current : null;
  const scope = routeBased ? "stops" : "area";
  let next;
  if (calendar || routes) {
    const { end } = calendarRange(date);
    for (let d = date; d < end && (!nextRuleChange || d < nextRuleChange); d = offsetDate(d, 1)) {
      if (rule.effective_to && d > rule.effective_to) break;
      if (!days.includes(weekday(d))) continue;
      const plan = dayPlan(calendar, routes, district, d);
      if (plan.status === "scheduled" && plan.streams.includes(stream)) {
        next = d;
        break;
      }
    }
  }
  const group = stream === "recycling" && timetable?.recycling_group?.find(
    (entry) => entry.days.length === days.length && days.every((day) => entry.days.includes(day)),
  );
  const stopSource = (!routes?.known_streams || routes.known_streams.includes(stream)) && routes?.source_url;
  const source = stopSource || group?.source_url || timetable?.source_url;
  const districtEn = township?.name_en || routes?.district_names?.[district];
  return { kind: "scheduled", stream: service, pickupStream: rule.pickup_stream, days, scope, district, districtEn, notice, next, source,
    serviceScope: routeBased ? timetable?.scope : undefined, partial: !!timetable?.partial_week };
}

function disposalLabelForRule(rule) {
  switch (rule.action_kind) {
    case "booking":
      return icon("calendar") + " " + t("預約清運", "Book a pickup");
    case "dropoff":
      return icon("pin") + " " + t("送至指定回收點", "Use a designated drop-off");
    case "components":
      return icon("guide") + " " + t("分開處理各部件", "Separate the parts for disposal");
    case "pickup": {
      const service = pickupService(rule);
      if (service) return pickupServiceLabel(service);
      break;
    }
    case "consult":
      if (rule.catalog) return icon("guide") + " " + t("查看當地交付方式", "See local handoff instructions");
      break;
  }
  return rule.stream === "check"
    ? icon("unconfirmed") + " " + esc(streamName("check"))
    : wasteLabel(rule.stream);
}

export function itemDisposalLabel({ records, plan }) {
  if (plan.kind === "location") return icon("pin") + " " + t("選擇所在地", "Choose your locality");
  const labels = new Set(records.map(disposalLabelForRule));
  // A single conditional rule only covers its named condition. Multiple variants can share a handoff.
  if (plan.kind === "condition" && (records.length === 1 || labels.size > 1)) {
    return icon("guide") + " " + t("選擇物品狀況", "Choose the item’s condition");
  }
  return labels.size === 1 ? [...labels][0] : icon("unconfirmed") + " " + esc(streamName("check"));
}

function weekdayList(days) {
  if (days.length === 7) return t("每天", "every day");
  const names = t(
    ["週一", "週二", "週三", "週四", "週五", "週六", "週日"],
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  );
  return days.map((d) => names[d - 1]).join(t("、", ", "));
}

export function itemPickupSummary(plan) {
  const messages = {
    components: t("各部分請分別交付", "Follow the handoff instructions for each part."),
    consult: plan.evidenceOnly ? t("若交付方式仍不清楚，請洽當地清潔隊。", "If the handoff is unclear, contact the local cleaning team.")
      : plan.publishedHandoff ? t("請依市府指引安排交付", "Follow the city’s handoff instructions.")
      : t("請洽當地清潔隊確認交付方式", "Confirm the handoff with the local cleaning team."),
    dropoff: t("請依指引送交指定回收管道", "Use the designated drop-off or take-back service."),
    booking: t("須預約，由清潔隊確認清運日", "Book ahead. The crew confirms the pickup date."),
    location: t("選擇所在地以查收運日", "Choose a locality for pickup days."),
    condition: t("收運日依物品狀況而異", "Pickup days depend on the item’s condition."),
    ambiguous: t("請向當地清潔單位確認收運日", "Confirm pickup days with the local authority."),
    unknown: t("當地收運日尚待查證", "Local pickup days are unverified."),
    stop: t("收運日依站點而異，請查站點班表", "Pickup days vary by stop. Check the stop timetable."),
  };
  if (plan.kind !== "scheduled") {
    const message = esc(messages[plan.kind] || messages.unknown);
    return plan.pickupStream ? pickupServiceLabel(plan.pickupStream) + " · " + message : message;
  }
  const days = esc(weekdayList(plan.days));
  const when = plan.scope === "stops"
    ? t(`${esc(plan.district || "全市")}部分站點 · ${days}`, `Some stops in ${esc(plan.districtEn || plan.district || "the city")} · ${days}`)
    : days;
  const next = plan.next
    ? ` · ${plan.partial ? t("下個已公布收運日", "Next confirmed pickup") : t("下個例行收運日", "Next regular pickup")} <time datetime="${esc(plan.next)}">${esc(plan.next)}</time>`
    : "";
  const notice = plan.notice
    ? " · " + (plan.notice.status === "suspended" ? t("所查日期暫停收運", "Collection suspended on the selected date") : t("所查日期班次調整", "Special schedule on the selected date"))
    : "";
  return `${plan.pickupStream ? pickupServiceLabel(plan.pickupStream) : wasteLabel(plan.stream)} · ${when}${next}${notice}`;
}
