//! Item handoff and next confirmed collection from reviewed civil timetables.
use crate::{
    calendar::{
        calendar_end, day_plan, district_calendar, offset_date, weekday, weekly_plan, Calendar,
        DailyRoutes,
    },
    guidance::pickup_service,
    rules::{CatalogRelation, ResolvedRule, Rule, RuleQuery},
    Localized,
};
use chrono::NaiveDate;
use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct Plan {
    pub kind: String,
    pub subdivision: Option<String>,
    pub days: Vec<u8>,
    pub next: Option<NaiveDate>,
    pub source: Option<String>,
    pub notice: Option<Localized<String>>,
    pub route_based: bool,
    pub partial: bool,
    pub steps: Vec<Step>,
}

#[derive(Clone, Serialize)]
pub struct Step {
    pub service: Option<String>,
    pub label: Localized<String>,
    pub kind: String,
    pub action_url: Option<String>,
    pub days: Vec<u8>,
    pub next: Option<NaiveDate>,
}

impl Plan {
    fn kind(kind: &str) -> Self {
        Self {
            kind: kind.to_owned(),
            subdivision: None,
            days: vec![],
            next: None,
            source: None,
            notice: None,
            route_based: false,
            partial: false,
            steps: vec![],
        }
    }
}

pub struct PickupContext<'a> {
    pub query: RuleQuery<'a>,
    pub calendar: Option<&'a Calendar>,
    pub routes: Option<&'a DailyRoutes>,
    pub next_rule_change: Option<NaiveDate>,
}

pub fn item_plan(
    rows: &[ResolvedRule<'_>],
    condition: Option<&str>,
    options: PickupContext<'_>,
) -> Plan {
    for (key, chosen) in [
        ("district", options.query.district),
        ("village", options.query.village),
    ] {
        if chosen.is_none()
            && rows.iter().any(|row| {
                if key == "district" {
                    row.rule.district.is_some()
                } else {
                    row.rule.village.is_some()
                }
            })
        {
            return Plan {
                subdivision: Some(key.to_owned()),
                ..Plan::kind("location")
            };
        }
    }
    if condition.is_none() && rows.iter().any(|row| row.rule.condition.is_some()) {
        return Plan::kind("condition");
    }
    let row = match rows {
        [] => return Plan::kind("unknown"),
        [row] => row,
        _ => return Plan::kind("ambiguous"),
    };
    let rule = row.rule.as_ref();
    if rule.action_kind == "consult"
        && row.catalog_relation == Some(CatalogRelation::EvidenceOnly)
        && rule.guide_choice.is_none()
    {
        return Plan::kind("consult");
    }
    if rule.action_kind == "components" {
        let steps = rule
            .steps
            .iter()
            .map(|step| {
                let component = Rule {
                    action_kind: step.action_kind.clone(),
                    pickup_stream: step.pickup_stream.clone(),
                    days: rule.days.clone(),
                    effective_to: rule.effective_to,
                    ..Rule::default()
                };
                let plan = handoff(&component, &options);
                Step {
                    service: step.pickup_stream.clone(),
                    label: step.label.clone(),
                    kind: plan.kind,
                    action_url: step.action_url.clone(),
                    days: plan.days,
                    next: plan.next,
                }
            })
            .collect();
        return Plan {
            steps,
            ..Plan::kind("components")
        };
    }
    handoff(rule, &options)
}

fn handoff(rule: &Rule, options: &PickupContext<'_>) -> Plan {
    if rule.action_kind != "pickup" {
        return Plan::kind(&rule.action_kind);
    }
    let Some(service) = pickup_service(rule) else {
        return Plan::kind("unknown");
    };
    let stream = if service == "general" {
        "garbage"
    } else {
        service
    };
    let PickupContext {
        query,
        calendar,
        routes,
        next_rule_change,
    } = *options;
    let date = query.date.naive();
    let district = query.district.unwrap_or_default();
    let township = calendar.and_then(|cal| district_calendar(cal, district));
    let timetable = township.or_else(|| calendar.map(|cal| &cal.city));
    let route_based = routes.is_some()
        || timetable.is_some_and(|table| table.route_dependent)
        || (district.is_empty() && calendar.is_some_and(|cal| !cal.district.is_empty()));
    let has_district =
        township.is_some() || routes.is_some_and(|routes| routes.districts.contains_key(district));
    if route_based && (query.village.is_some() || (!district.is_empty() && !has_district)) {
        return Plan::kind("stop");
    }
    if stream == "recycling"
        && rule.days.is_empty()
        && timetable.is_some_and(|table| !table.recycling_group.is_empty())
    {
        return Plan::kind("unknown");
    }
    let days: Vec<_> = (1..=7)
        .filter(|day| {
            if !rule.days.is_empty() && !rule.days.contains(day) {
                return false;
            }
            if calendar.is_some() || routes.is_some() {
                return weekly_plan(calendar, routes, district, *day)
                    .streams
                    .iter()
                    .any(|s| s == stream);
            }
            rule.days.contains(day)
        })
        .collect();
    if days.is_empty() {
        return Plan::kind(if route_based { "stop" } else { "unknown" });
    }
    let today = day_plan(calendar, routes, district, date);
    let notice = matches!(today.status.as_str(), "special" | "suspended")
        .then_some(today.note)
        .flatten();
    let mut next = None;
    let mut day = date;
    let end = calendar_end(date);
    while (calendar.is_some() || routes.is_some())
        && day < end
        && next_rule_change.is_none_or(|limit| day < limit)
        && rule.effective_to.is_none_or(|until| day <= until.naive())
    {
        if days.contains(&weekday(day)) {
            let plan = day_plan(calendar, routes, district, day);
            if plan.status == "scheduled" && plan.streams.iter().any(|value| value == stream) {
                next = Some(day);
                break;
            }
        }
        let Some(tomorrow) = offset_date(day, 1) else {
            break;
        };
        day = tomorrow;
    }
    let stop_source = routes
        .filter(|routes| {
            routes
                .known_streams
                .as_ref()
                .is_none_or(|known| known.iter().any(|value| value == stream))
        })
        .and_then(|route| route.source_url.clone());
    let group_source = timetable
        .filter(|_| stream == "recycling")
        .and_then(|table| {
            table.recycling_group.iter().find(|group| {
                group.days.len() == days.len() && days.iter().all(|day| group.days.contains(day))
            })
        })
        .and_then(|group| group.source_url.clone());
    let source = stop_source
        .or(group_source)
        .or_else(|| timetable.and_then(|table| table.source_url.clone()));
    Plan {
        days,
        next,
        source,
        notice,
        route_based,
        partial: timetable.is_some_and(|table| table.partial_week),
        ..Plan::kind("scheduled")
    }
}
