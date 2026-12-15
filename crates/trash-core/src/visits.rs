//! Reviewed stop eligibility and home pickup ordering.
use crate::{
    boundaries::Point,
    calendar::{
        day_plan, district_calendar, offset_date, service_exception, weekday, Calendar,
        DailyRoutes, StopNote,
    },
    Localized,
};
use chrono::{Datelike, NaiveDate};
use regex::Regex;
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::LazyLock,
};
use unicode_normalization::UnicodeNormalization;

const MATERIALS: &[&str] = &["garbage", "food", "recycling"];
/// Match local addresses using the same width and Taiwan spelling as the web directory.
pub fn place_search_text(value: &str) -> String {
    value
        .nfkc()
        .flat_map(char::to_lowercase)
        .map(|c| if c == '台' { '臺' } else { c })
        .collect()
}

const EPSILON: f64 = 1e-8;

#[derive(Clone, serde::Serialize, Deserialize)]
pub struct PickupAction {
    pub url: String,
    pub title: Localized<String>,
    pub note: Option<Localized<String>>,
    pub from: Option<String>,
    pub through: Option<String>,
    pub days: Option<Vec<u8>>,
    pub stream: Option<String>,
}

#[derive(Clone, Deserialize)]
pub struct Region {
    pub id: String,
    pub calendar: Option<Calendar>,
    pub daily_routes: Option<DailyRoutes>,
    pub snapshots: BTreeMap<String, Snapshot>,
    pub bulky: Option<serde_json::Value>,
    pub fleet: Option<crate::fleet::Feed>,
    #[serde(default)]
    pub live_review: crate::stop_live::LiveReview,
    #[serde(default)]
    pub pickup_actions: BTreeMap<String, Vec<PickupAction>>,
}

#[derive(Clone, Deserialize)]
pub struct Snapshot {
    pub records: Vec<Place>,
    pub catalog: String,
    pub publisher: String,
    pub attribution: Option<String>,
    pub license: Option<String>,
    pub license_url: Option<String>,
    pub retrieved_at: Option<String>,
    #[serde(default)]
    pub street_shapes: Vec<ShapeReference>,
}

#[derive(Clone, Deserialize)]
pub struct Place {
    pub id: String,
    pub addr: Option<String>,
    pub district: Option<String>,
    pub village: Option<String>,
    pub kind: Option<String>,
    pub route_id: Option<String>,
    pub route: Option<String>,
    pub sequence: Option<u32>,
    pub run: Option<String>,
    pub responsibility: Option<String>,
    pub route_complete: Option<bool>,
    pub route_order_known: Option<bool>,
    pub point_basis: Option<String>,
    pub point_source_url: Option<String>,
    pub scheduled_plate: Option<String>,
    pub time: Option<String>,
    pub end_time: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub name: Option<String>,
    pub operator: Option<String>,
    pub permit: Option<String>,
    pub phone: Option<String>,
    pub note: Option<serde_json::Value>,
    pub source_url: Option<String>,
    pub timetable_source_url: Option<String>,
    pub time_basis: Option<String>,
    pub visit_kind: Option<String>,
    pub service_year: Option<i32>,
    pub service_months: Option<Vec<u32>>,
    pub service_days: Option<Vec<u8>>,
    pub days: Option<BTreeMap<String, Vec<u8>>>,
    pub days_correction: Option<BTreeMap<String, Correction>>,
    pub house_reference: Option<serde_json::Value>,
}

#[derive(Clone, Deserialize)]
pub struct ShapeReference {
    pub asset: String,
    pub route: String,
    pub stream: String,
    pub run: String,
    pub weekdays: Vec<u8>,
    pub valid_from: NaiveDate,
    pub valid_through: NaiveDate,
    pub source_url: String,
    pub license_url: String,
    pub attribution: String,
}

#[derive(Clone, Deserialize)]
pub struct Correction {
    pub source_url: String,
    pub published: Option<NaiveDate>,
    pub verified_from: Option<NaiveDate>,
    pub original_days: Option<Vec<u8>>,
    #[serde(default)]
    pub unconfirmed_days: Vec<u8>,
}

impl Place {
    pub fn point(&self) -> Option<Point> {
        let point = Point {
            lat: self.lat?,
            lon: self.lon?,
        };
        point.valid().then_some(point)
    }

    fn site_key<'a>(&'a self, area: &'a str) -> SiteKey<'a> {
        if let Some(point) = self.point() {
            let address = self
                .house_reference
                .as_ref()
                .and(self.addr.as_deref())
                .unwrap_or_default();
            SiteKey::Mapped(point.lat.to_bits(), point.lon.to_bits(), address)
        } else {
            SiteKey::Address(
                area,
                self.district(),
                self.addr
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&self.id),
            )
        }
    }

    fn district(&self) -> &str {
        self.district.as_deref().unwrap_or_default()
    }
}

static NOTES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[(【]([^()【】]+)[)】]").unwrap());
static TAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[)】\s]+([^()【】\s]+)$").unwrap());
static TIMING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"星期|禮拜|[週周][一二三四五六日天1-7]|[每隔逢][月週周]|[單雙奇偶][月週周日]|第[一二三四五1-5]+(?:個)?[週周]|[寒暑]假|^[一二三四五六日](?:[、,.][一二三四五六日])+(?:$|收|行)|代清業者"
).unwrap()
});
static UNKNOWN: LazyLock<StopNote> = LazyLock::new(|| StopNote {
    unconfirmed: true,
    ..StopNote::default()
});

pub fn annotation<'a>(place: &Place, cal: Option<&'a Calendar>) -> Option<&'a StopNote> {
    let rules = &cal?.stop_notes.as_ref()?.rules;
    let address = place.addr.as_ref()?.nfkc().collect::<String>();
    let table = |text: &str| {
        rules
            .iter()
            .find(|rule| rule.text.iter().any(|s| s.nfkc().eq(text.chars())))
    };
    let mut found: Option<&StopNote> = None;
    let entries = NOTES
        .captures_iter(&address)
        .filter_map(|capture| capture.get(1))
        .chain(TAIL.captures(&address).and_then(|capture| capture.get(1)));
    for entry in entries {
        let text = entry.as_str().trim();
        let rule = table(text).or_else(|| TIMING.is_match(text).then_some(&*UNKNOWN));
        if let Some(rule) = rule {
            if found.is_some_and(|prior| !std::ptr::eq(prior, rule)) {
                return Some(&UNKNOWN);
            }
            found = Some(rule);
        }
    }
    found
}

pub fn eligible(
    place: &Place,
    date: NaiveDate,
    stream: &str,
    item_days: &[u8],
    calendar: Option<&Calendar>,
    reported: bool,
) -> bool {
    if place.time_basis.as_deref() == Some("superseded")
        || place.service_year.is_some_and(|year| year != date.year())
        || place
            .service_months
            .as_ref()
            .is_some_and(|months| !months.contains(&date.month()))
        || service_exception(calendar, place.district(), date).is_some()
    {
        return false;
    }
    let day = weekday(date);
    if !item_days.is_empty() && !item_days.contains(&day) {
        return false;
    }
    let key = if stream == "general" {
        "garbage"
    } else {
        stream
    };
    if let Some(note) = annotation(place, calendar) {
        if note.unconfirmed
            || note.days.as_ref().is_some_and(|days| !days.contains(&day))
            || note.except_days.contains(&day)
            || (!key.is_empty() && note.unknown_materials)
        {
            return false;
        }
        if key.is_empty() && note.extra_days.contains(&day) {
            return true;
        }
    }
    if key.is_empty()
        && place
            .service_days
            .as_ref()
            .is_some_and(|days| days.contains(&day))
    {
        return true;
    }
    if let Some(materials) = &place.days {
        let verified = |key: &str, days: &[u8]| {
            let original = place
                .days_correction
                .as_ref()
                .and_then(|m| m.get(key))
                .filter(|correction| {
                    correction
                        .published
                        .or(correction.verified_from)
                        .is_some_and(|from| date < from)
                });
            original
                .map_or(days, |row| row.original_days.as_deref().unwrap_or_default())
                .contains(&day)
        };
        return if key.is_empty() {
            materials.iter().any(|(key, days)| verified(key, days))
        } else {
            materials.get(key).is_some_and(|days| verified(key, days))
        };
    }
    if place.service_days.is_some() || reported {
        return false;
    }
    let plan = day_plan(calendar, None, place.district(), date);
    plan.status == "scheduled"
        && !plan.route_based
        && (key.is_empty() || plan.streams.iter().any(|stream| stream == key))
}

pub fn timetable_minute(value: &str) -> Option<u16> {
    let bytes = value.as_bytes();
    if bytes.len() != 5
        || bytes[2] != b':'
        || ![0, 1, 3, 4].iter().all(|&i| bytes[i].is_ascii_digit())
    {
        return None;
    }
    let hour = value[..2].parse::<u16>().ok()?;
    let minute = value[3..].parse::<u16>().ok()?;
    (hour <= 24 && minute < 60).then_some(hour * 60 + minute)
}

#[derive(Clone, Copy)]
struct Period {
    date: NaiveDate,
    start: Option<u16>,
    end: Option<u16>,
}

fn periods(place: &Place, date: NaiveDate) -> Vec<Period> {
    let Some(start) = place.time.as_deref().and_then(timetable_minute) else {
        return vec![Period {
            date,
            start: None,
            end: None,
        }];
    };
    let end = place.end_time.as_deref().and_then(timetable_minute);
    let mut periods = Vec::new();
    if start < 1440 {
        periods.push(Period {
            date,
            start: Some(start),
            end: end.map(|minute| minute.min(1440)),
        });
    }
    if start >= 1440 || end.is_some_and(|minute| minute > 1440) {
        if let Some(date) = offset_date(date, -1) {
            periods.push(Period {
                date,
                start: Some(start.saturating_sub(1440)),
                end: end.and_then(|value| value.checked_sub(1440)),
            });
        }
    }
    periods
}

pub struct Visit<'a> {
    pub area: &'a str,
    pub kind: &'static str,
    pub place: &'a Place,
    pub snapshot: &'a Snapshot,
    pub metres: f64,
    pub saved: bool,
    pub service_date: NaiveDate,
    pub start: u16,
    pub end: Option<u16>,
    pub streams: Vec<String>,
}

#[derive(Default)]
pub struct Visits<'a> {
    pub visits: Vec<Visit<'a>>,
    pub notices: BTreeMap<String, Localized<String>>,
    pub evidence: BTreeSet<String>,
    pub uncertain: bool,
}

impl Region {
    pub fn facility_opening_minutes(&self, id: &str, date: NaiveDate) -> Option<Vec<u16>> {
        let snapshot = self.snapshots.get("facilities")?;
        let place = snapshot
            .records
            .iter()
            .find(|place| place.id == id && place.kind.as_deref() == Some("timed_facility"))?;
        let mut result = Visits::default();
        facility_visits(&mut result, self, snapshot, place, date, f64::INFINITY);
        if result.uncertain {
            return None;
        }
        let mut starts: Vec<_> = result
            .visits
            .iter()
            .map(|visit| visit.start)
            .filter(|start| *start < 24 * 60)
            .collect();
        starts.sort_unstable();
        starts.dedup();
        Some(starts)
    }
}

pub struct Nearby<'a> {
    pub date: NaiveDate,
    pub home_area: &'a str,
    pub district: &'a str,
    pub point: Option<Point>,
    pub radius: f64,
    pub saved: &'a BTreeMap<String, BTreeSet<String>>,
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum SiteKey<'a> {
    Mapped(u64, u64, &'a str),
    Address(&'a str, &'a str, &'a str),
}

/// All published calls at the same site, including different routes serving the same point.
pub fn site_visits<'a>(
    region: &'a Region,
    directory: &str,
    place: &'a Place,
    date: NaiveDate,
) -> Visits<'a> {
    collect_nearby_visits(
        [region],
        Nearby {
            date,
            home_area: &region.id,
            district: "",
            point: None,
            radius: f64::INFINITY,
            saved: &BTreeMap::new(),
        },
        Some((directory, place.site_key(&region.id))),
    )
}

pub fn nearby_visits<'a>(
    regions: impl IntoIterator<Item = &'a Region>,
    request: Nearby<'_>,
) -> Visits<'a> {
    collect_nearby_visits(regions, request, None)
}

fn collect_nearby_visits<'a>(
    regions: impl IntoIterator<Item = &'a Region>,
    request: Nearby<'_>,
    site: Option<(&str, SiteKey<'_>)>,
) -> Visits<'a> {
    let mut result = Visits::default();
    for region in regions {
        let radius = if region.id == request.home_area {
            request.radius
        } else {
            request.radius.min(400.0)
        };
        let calendar = region.calendar.as_ref();
        let reported = region
            .daily_routes
            .as_ref()
            .is_some_and(|routes| routes.reported_streams.is_some());
        for (kind, key) in [("stop", "schedule"), ("facility", "facilities")] {
            if site
                .as_ref()
                .is_some_and(|(directory, _)| *directory != key)
            {
                continue;
            }
            let Some(snapshot) = region.snapshots.get(key) else {
                continue;
            };
            for place in &snapshot.records {
                if site
                    .as_ref()
                    .is_some_and(|(_, wanted)| place.site_key(&region.id) != *wanted)
                {
                    continue;
                }
                let facility = kind == "facility";
                if (facility && place.kind.as_deref() != Some("timed_facility"))
                    || (!facility && place.kind.as_deref().is_some_and(|kind| kind != "stop"))
                {
                    continue;
                }
                let saved = !facility
                    && request
                        .saved
                        .get(&region.id)
                        .is_some_and(|ids| ids.contains(&place.id));
                let mapped = place.point();
                if mapped.is_none() && request.point.is_some() && (facility || !saved) {
                    continue;
                }
                let metres = request
                    .point
                    .zip(mapped)
                    .map(|(a, b)| a.distance(b))
                    .unwrap_or(f64::INFINITY);
                if !saved
                    && if request.point.is_some() {
                        metres > radius + EPSILON
                    } else {
                        region.id != request.home_area
                            || (!request.district.is_empty()
                                && !place.district().is_empty()
                                && request.district != place.district())
                    }
                {
                    continue;
                }
                if facility {
                    facility_visits(&mut result, region, snapshot, place, request.date, metres);
                    continue;
                }
                let local = calendar
                    .map(|cal| district_calendar(cal, place.district()).unwrap_or(&cal.city));
                if place.days.is_none() && place.service_days.is_none() {
                    if let Some(source) = local.and_then(|table| table.source_url.clone()) {
                        result.evidence.insert(source);
                    }
                }
                for correction in place.days_correction.iter().flat_map(|map| map.values()) {
                    result.evidence.insert(correction.source_url.clone());
                }
                if let Some(note) = annotation(place, calendar) {
                    if let Some(notes) = calendar.and_then(|cal| cal.stop_notes.as_ref()) {
                        result.evidence.insert(notes.source_url.clone());
                    }
                    if note.unconfirmed {
                        result.uncertain = true;
                        continue;
                    }
                }
                for period in periods(place, request.date) {
                    if is_suspended(&mut result, calendar, place, period.date) {
                        continue;
                    }
                    if !eligible(place, period.date, "", &[], calendar, reported) {
                        if place.days.is_none() && place.service_days.is_none() {
                            let plan = day_plan(calendar, None, place.district(), period.date);
                            result.uncertain |=
                                reported || plan.status == "unknown" || plan.route_based;
                        }
                        continue;
                    }
                    let Some(start) = period.start else {
                        result.uncertain = true;
                        continue;
                    };
                    let streams = MATERIALS
                        .iter()
                        .filter(|stream| {
                            eligible(place, period.date, stream, &[], calendar, reported)
                        })
                        .map(|stream| (*stream).into())
                        .collect();
                    result.visits.push(Visit {
                        area: &region.id,
                        kind,
                        place,
                        snapshot,
                        metres,
                        saved,
                        service_date: period.date,
                        start,
                        end: period.end,
                        streams,
                    });
                }
            }
        }
    }
    result.visits.sort_by(|a, b| {
        a.start
            .cmp(&b.start)
            .then(a.metres.total_cmp(&b.metres))
            .then(a.place.id.cmp(&b.place.id))
            .then(a.area.cmp(b.area))
    });
    result
}

fn is_suspended(
    result: &mut Visits<'_>,
    calendar: Option<&Calendar>,
    place: &Place,
    date: NaiveDate,
) -> bool {
    if let Some(notice) = service_exception(calendar, place.district(), date) {
        result
            .notices
            .insert(notice.source_url.clone(), notice.note.clone());
        true
    } else {
        false
    }
}

fn facility_visits<'a>(
    result: &mut Visits<'a>,
    region: &'a Region,
    snapshot: &'a Snapshot,
    place: &'a Place,
    date: NaiveDate,
    metres: f64,
) {
    if is_suspended(result, region.calendar.as_ref(), place, date) {
        return;
    }
    let hours = region
        .calendar
        .as_ref()
        .and_then(|calendar| calendar.facility_hours.as_ref());
    if let Some(hours) = hours {
        result.evidence.insert(hours.source_url.clone());
    }
    let operator: String = place
        .operator
        .as_deref()
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let rule = hours
        .filter(|hours| date >= hours.effective_from)
        .and_then(|hours| {
            hours.rule.iter().find(|rule| {
                rule.operators.contains(&operator)
                    && Some(rule.note.as_str())
                        == place.note.as_ref().and_then(serde_json::Value::as_str)
            })
        });
    let Some(rule) = rule else {
        result.uncertain = true;
        return;
    };
    for window in rule
        .period
        .iter()
        .filter(|period| period.days.contains(&weekday(date)))
        .flat_map(|period| &period.windows)
    {
        let Some((start, end)) = window.split_once('–') else {
            continue;
        };
        let Some(start) = timetable_minute(start) else {
            continue;
        };
        result.visits.push(Visit {
            area: &region.id,
            kind: "facility",
            place,
            snapshot,
            metres,
            saved: false,
            service_date: date,
            start,
            end: timetable_minute(end),
            streams: rule.streams.clone(),
        });
    }
}

struct IndexedVisit {
    site: usize,
    last_minute: u16,
    metres: f64,
    saved: bool,
}

/// Keeps the small fields needed to advance the Home preview without reopening a timetable.
pub struct UpcomingIndex(Vec<IndexedVisit>);

impl UpcomingIndex {
    pub fn new(visits: &[Visit<'_>]) -> Self {
        let mut sites = BTreeMap::new();
        let indexed = visits
            .iter()
            .map(|visit| {
                let key = visit.place.site_key(visit.area);
                let next = sites.len();
                IndexedVisit {
                    site: *sites.entry(key).or_insert(next),
                    last_minute: visit.end.unwrap_or(visit.start),
                    metres: visit.metres,
                    saved: visit.saved,
                }
            })
            .collect();
        Self(indexed)
    }

    pub fn select(&self, minute: u16) -> (Vec<usize>, u32) {
        let visits = &self.0;
        let mut seen = BTreeSet::new();
        let future = visits
            .iter()
            .enumerate()
            .filter(|(_, visit)| visit.last_minute >= minute);
        let mut selected: Vec<_> = future
            .clone()
            .filter(|(_, visit)| visit.saved && seen.insert(visit.site))
            .take(4)
            .map(|(index, _)| index)
            .collect();
        if selected.len() < 4 {
            let mut remaining: Vec<_> = future
                .filter(|(_, visit)| seen.insert(visit.site))
                .collect();
            if let Some(index) = remaining
                .iter()
                .position(|(_, visit)| visit.metres <= 50.0 + EPSILON)
            {
                selected.push(remaining.remove(index).0);
            }
            remaining.sort_by(|a, b| a.1.metres.total_cmp(&b.1.metres));
            selected.extend(
                remaining
                    .into_iter()
                    .take(4 - selected.len())
                    .map(|(index, _)| index),
            );
        }
        let farthest = selected
            .iter()
            .skip(1)
            .map(|&index| visits[index].metres)
            .filter(|metres| metres.is_finite())
            .fold(0.0, f64::max);
        let mut radius = 50;
        while farthest > f64::from(radius) + EPSILON {
            radius *= 2;
        }
        (selected, radius)
    }
}

pub fn upcoming(visits: &[Visit<'_>], minute: u16) -> (Vec<usize>, u32) {
    UpcomingIndex::new(visits).select(minute)
}
