//! Collection plans on explicitly supplied Taiwan civil dates.
use crate::Localized;
use chrono::{Datelike, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Deserialize, Default)]
pub struct Calendar {
    #[serde(flatten)]
    pub city: Timetable,
    #[serde(default)]
    pub district: Vec<Timetable>,
    pub facility_hours: Option<FacilityHours>,
    pub stop_notes: Option<StopNotes>,
}

#[derive(Clone, Deserialize, Default)]
pub struct Timetable {
    pub name: Option<String>,
    pub name_en: Option<String>,
    pub source_url: Option<String>,
    pub scope: Option<Localized<String>>,
    pub weekdays: Option<Vec<u8>>,
    #[serde(default)]
    pub streams: Vec<String>,
    #[serde(default)]
    pub sources: Vec<String>,
    #[serde(default)]
    pub partial_week: bool,
    #[serde(default)]
    pub route_dependent: bool,
    #[serde(default)]
    pub recycling_group: Vec<RecyclingGroup>,
    #[serde(default)]
    pub weekday_service: Vec<WeekdayService>,
    #[serde(default)]
    pub exception: Vec<Exception>,
    #[serde(default)]
    pub event: Vec<Event>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct RecyclingGroup {
    pub days: Vec<u8>,
    pub source_url: Option<String>,
    #[serde(flatten)]
    pub details: BTreeMap<String, serde_json::Value>,
}

#[derive(Clone, Deserialize)]
pub struct WeekdayService {
    days: Vec<u8>,
    streams: Option<Vec<String>>,
    source_url: Option<String>,
    #[serde(default)]
    sources: Vec<String>,
    scope: Option<Localized<String>>,
    effective_from: Option<NaiveDate>,
    effective_to: Option<NaiveDate>,
}

#[derive(Clone, Deserialize)]
pub struct Exception {
    pub dates: Vec<NaiveDate>,
    pub status: String,
    pub source_url: String,
    pub note: Localized<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Event {
    pub dates: Vec<NaiveDate>,
    #[serde(flatten)]
    pub details: BTreeMap<String, serde_json::Value>,
}

#[derive(Clone, Deserialize, Default)]
pub struct DailyRoutes {
    pub source_url: Option<String>,
    #[serde(default)]
    pub weekdays: Vec<Option<Vec<String>>>,
    #[serde(default)]
    pub districts: BTreeMap<String, Vec<Option<Vec<String>>>>,
    #[serde(default)]
    pub district_names: BTreeMap<String, String>,
    pub known_streams: Option<Vec<String>>,
    pub reported_streams: Option<serde_json::Value>,
}

#[derive(Clone, Deserialize)]
pub struct FacilityHours {
    pub source_url: String,
    pub effective_from: NaiveDate,
    pub rule: Vec<FacilityRule>,
}

#[derive(Clone, Deserialize)]
pub struct FacilityRule {
    pub operators: Vec<String>,
    pub note: String,
    pub streams: Vec<String>,
    pub period: Vec<FacilityPeriod>,
}

#[derive(Clone, Deserialize)]
pub struct FacilityPeriod {
    pub days: Vec<u8>,
    pub windows: Vec<String>,
}

#[derive(Clone, Deserialize)]
pub struct StopNotes {
    pub source_url: String,
    pub rules: Vec<StopNote>,
}

#[derive(Clone, Deserialize, Default)]
pub struct StopNote {
    pub text: Vec<String>,
    pub days: Option<Vec<u8>>,
    #[serde(default)]
    pub except_days: Vec<u8>,
    #[serde(default)]
    pub extra_days: Vec<u8>,
    #[serde(default)]
    pub unknown_materials: bool,
    #[serde(default)]
    pub unconfirmed: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayPlan {
    pub status: String,
    pub streams: Vec<String>,
    pub groups: Vec<RecyclingGroup>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<Localized<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<Localized<String>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub events: Vec<Event>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub route_based: bool,
}

impl Default for DayPlan {
    fn default() -> Self {
        Self {
            status: "unknown".into(),
            streams: vec![],
            groups: vec![],
            source: None,
            sources: vec![],
            scope: None,
            note: None,
            events: vec![],
            route_based: false,
        }
    }
}

pub fn offset_date(date: NaiveDate, days: i64) -> Option<NaiveDate> {
    date.checked_add_signed(chrono::TimeDelta::days(days))
}

pub fn calendar_end(date: NaiveDate) -> NaiveDate {
    date.checked_add_months(Months::new(2)).unwrap_or(date)
}

pub fn weekday(date: NaiveDate) -> u8 {
    date.weekday().number_from_monday() as u8
}

pub fn district_calendar<'a>(calendar: &'a Calendar, district: &str) -> Option<&'a Timetable> {
    calendar
        .district
        .iter()
        .find(|entry| entry.name.as_deref() == Some(district))
}

pub fn exception(timetable: &Timetable, date: NaiveDate) -> Option<&Exception> {
    timetable
        .exception
        .iter()
        .find(|entry| entry.dates.contains(&date))
}

pub fn service_exception<'a>(
    calendar: Option<&'a Calendar>,
    district: &str,
    date: NaiveDate,
) -> Option<&'a Exception> {
    let calendar = calendar?;
    district_calendar(calendar, district)
        .and_then(|entry| exception(entry, date))
        .or_else(|| exception(&calendar.city, date))
}

fn push_unique(dest: &mut Vec<String>, value: String) {
    if !dest.contains(&value) {
        dest.push(value);
    }
}

pub fn day_plan(
    calendar: Option<&Calendar>,
    routes: Option<&DailyRoutes>,
    district: &str,
    date: NaiveDate,
) -> DayPlan {
    let mut plan = plan_for(calendar, routes, district, weekday(date), Some(date));
    let Some(calendar) = calendar else {
        return plan;
    };
    let local: &[Timetable] = if district.is_empty() {
        &calendar.district
    } else {
        district_calendar(calendar, district)
            .map(std::slice::from_ref)
            .unwrap_or_default()
    };
    if district.is_empty() && exception(&calendar.city, date).is_none() {
        let mut changes = local.iter().filter_map(|entry| exception(entry, date));
        if let Some(first) = changes.next() {
            let mut sources = vec![first.source_url.clone()];
            for change in changes {
                push_unique(&mut sources, change.source_url.clone());
            }
            plan = DayPlan {
                status: "special".into(), source: Some(first.source_url.clone()), sources,
                note: Some(Localized {
                    zh: "部分鄉鎮市區調整班次，請選所在地確認。".into(),
                    en: "Some districts have service changes. Choose your district for its timetable.".into(),
                }),
                ..DayPlan::default()
            };
        }
    }
    for timetable in std::iter::once(&calendar.city).chain(local) {
        for mut event in timetable
            .event
            .iter()
            .filter(|event| event.dates.contains(&date))
            .cloned()
        {
            for (key, value) in [
                ("district", &timetable.name),
                ("district_en", &timetable.name_en),
            ] {
                if let Some(value) = value {
                    event.details.insert(key.into(), value.clone().into());
                }
            }
            plan.events.push(event);
        }
    }
    plan
}

pub fn weekly_plan(
    calendar: Option<&Calendar>,
    routes: Option<&DailyRoutes>,
    district: &str,
    day: u8,
) -> DayPlan {
    plan_for(calendar, routes, district, day, None)
}

fn plan_for(
    calendar: Option<&Calendar>,
    routes: Option<&DailyRoutes>,
    district: &str,
    day: u8,
    date: Option<NaiveDate>,
) -> DayPlan {
    let local = calendar.and_then(|calendar| district_calendar(calendar, district));
    let city = calendar.map(|calendar| &calendar.city);
    if let Some(notice) = date.and_then(|date| service_exception(calendar, district, date)) {
        return DayPlan {
            status: notice.status.clone(),
            note: Some(notice.note.clone()),
            source: Some(notice.source_url.clone()),
            ..DayPlan::default()
        };
    }
    if let Some(routes) = routes {
        let week = if district.is_empty() {
            Some(&routes.weekdays)
        } else {
            routes.districts.get(district)
        };
        if let Some(Some(streams)) =
            week.and_then(|week| day.checked_sub(1).and_then(|i| week.get(usize::from(i))))
        {
            let mut streams = streams.clone();
            let mut sources = Vec::new();
            let mut groups = Vec::new();
            let mut scope = None;
            let status = if let Some(known) = &routes.known_streams {
                let published = plan_for(calendar, None, district, day, date);
                let extra = published
                    .streams
                    .into_iter()
                    .filter(|stream| !known.contains(stream))
                    .collect::<Vec<_>>();
                if streams
                    .iter()
                    .chain(&extra)
                    .any(|stream| stream == "recycling")
                {
                    groups = published.groups;
                }
                if !extra.is_empty() || !groups.is_empty() {
                    sources.extend(published.source.into_iter().chain(published.sources));
                }
                for value in extra {
                    push_unique(&mut streams, value);
                }
                scope = published
                    .scope
                    .or_else(|| city.and_then(|city| city.scope.clone()));
                if !streams.is_empty() {
                    "scheduled"
                } else if published.status == "off" {
                    "off"
                } else {
                    "unknown"
                }
            } else if streams.is_empty() {
                "off"
            } else {
                "scheduled"
            };
            return DayPlan {
                status: status.into(),
                streams,
                groups,
                sources,
                scope,
                source: routes.source_url.clone(),
                route_based: true,
                ..DayPlan::default()
            };
        }
    }
    let Some(timetable) = local.or(city) else {
        return DayPlan::default();
    };
    let Some(week) = &timetable.weekdays else {
        if let Some(calendar) = calendar.filter(|_| district.is_empty()) {
            let mut streams = Vec::new();
            let mut sources = Vec::new();
            for entry in &calendar.district {
                let Some(name) = &entry.name else { continue };
                let plan = plan_for(Some(calendar), None, name, day, date);
                if plan.status != "scheduled" {
                    continue;
                }
                for stream in plan.streams {
                    push_unique(&mut streams, stream);
                }
                if let Some(source) = plan.source {
                    push_unique(&mut sources, source);
                }
            }
            if !streams.is_empty() {
                return DayPlan {
                    status: "scheduled".into(),
                    streams,
                    source: timetable.source_url.clone(),
                    sources,
                    route_based: true,
                    scope: timetable.scope.clone(),
                    ..DayPlan::default()
                };
            }
        }
        return DayPlan {
            source: timetable.source_url.clone(),
            scope: timetable.scope.clone(),
            ..DayPlan::default()
        };
    };
    let service = timetable
        .weekday_service
        .iter()
        .find(|entry| entry.days.contains(&day));
    if let Some(outdated) = service.filter(|service| {
        date.is_some_and(|date| {
            service.effective_from.is_some_and(|from| date < from)
                || service.effective_to.is_some_and(|to| date > to)
        })
    }) {
        return DayPlan {
            source: outdated.source_url.clone(),
            ..DayPlan::default()
        };
    }
    let scheduled = week.contains(&day);
    let streams = if scheduled {
        service
            .and_then(|service| service.streams.clone())
            .unwrap_or_else(|| timetable.streams.clone())
    } else {
        vec![]
    };
    let groups = if streams.iter().any(|stream| stream == "recycling") {
        timetable
            .recycling_group
            .iter()
            .filter(|group| group.days.contains(&day))
            .cloned()
            .collect()
    } else {
        vec![]
    };
    let status = if scheduled {
        "scheduled"
    } else if timetable.partial_week {
        "unknown"
    } else {
        "off"
    };
    let mut sources = timetable.sources.clone();
    if let Some(service) = service {
        sources.extend(service.sources.clone());
        if timetable.source_url != service.source_url {
            sources.extend(timetable.source_url.clone());
        }
    }
    DayPlan {
        status: status.into(),
        streams,
        groups,
        source: service
            .and_then(|entry| entry.source_url.clone())
            .or_else(|| timetable.source_url.clone()),
        sources,
        route_based: timetable.route_dependent,
        scope: service
            .and_then(|service| service.scope.clone())
            .or_else(|| timetable.scope.clone()),
        ..DayPlan::default()
    }
}
