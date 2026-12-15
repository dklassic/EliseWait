//! Match a GPS observation to reviewed stop evidence without treating a timetable
//! or a municipal estimate as an observed arrival.
use crate::{
    boundaries::Point,
    calendar::weekday,
    fleet::Vehicle,
    visits::{timetable_minute, Place, Region},
};
use chrono::{DateTime, NaiveDate};
use serde::Deserialize;
use std::collections::BTreeMap;
use unicode_normalization::UnicodeNormalization;

const MINUTE: i64 = 60000;
const TAIWAN: i64 = 480 * MINUTE;

#[derive(Clone, Deserialize, Default)]
pub struct LiveReview {
    pub route_relay: Option<RouteRelay>,
    #[serde(default)]
    pub assigned_trips: Vec<Assignment>,
    pub chiayi_trip: Option<ChiayiTrip>,
    pub chiayi_street_trip: Option<ChiayiTrip>,
    #[serde(default)]
    pub city_estimate_scopes: Vec<CityScope>,
    pub estimates: Option<crate::fleet::Feed>,
    #[serde(default)]
    arrival_routes: Vec<String>,
    #[serde(default)]
    arrival_streams: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    arrival_models: Vec<kaohsiung::ArrivalModel>,
}

#[derive(Clone, Deserialize)]
pub struct RouteRelay {
    routes: Vec<String>,
    reviewed_weekday: Option<u8>,
}

#[derive(Clone, Deserialize)]
pub struct Assignment {
    enabled: bool,
    route_id: String,
    district: String,
    plate: String,
    first_sequence: u32,
    ordered_progress: Option<bool>,
    reviewed: NaiveDate,
    review_until: NaiveDate,
    weekdays: Vec<u8>,
    visits: Vec<Visit>,
}

#[derive(Clone, Deserialize)]
struct Visit {
    stop: String,
    start: String,
    end: String,
    address: String,
    lat: f64,
    lon: f64,
}

#[derive(Clone, Deserialize)]
pub struct ChiayiTrip {
    route_id: String,
    route_label: String,
    source_url: String,
    plate: String,
    service: String,
    reviewed: NaiveDate,
    review_until: NaiveDate,
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    weekdays: Vec<u8>,
    stops: Vec<ChiayiStop>,
    district: Option<String>,
    street: Option<String>,
    entrance: Option<String>,
    entry_point: Option<(f64, f64)>,
    #[serde(default)]
    sources: Vec<String>,
    #[serde(default)]
    street_points: Vec<(f64, f64)>,
}

#[derive(Clone, Deserialize)]
struct ChiayiStop {
    id: String,
    addr: String,
    time: String,
    locality: Option<String>,
    #[serde(default)]
    points: Vec<(f64, f64)>,
    point: Option<(f64, f64)>,
    sequence: Option<u32>,
}

#[derive(Clone, Deserialize)]
pub struct CityScope {
    route: String,
    source_route: String,
    stream: String,
    plate: String,
    weekday: u8,
    visits: Vec<String>,
    reviewed_on: Option<NaiveDate>,
}

fn on(date: NaiveDate, time: &str) -> Option<i64> {
    let start = date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis() - TAIWAN;
    Some(start + MINUTE * i64::from(timetable_minute(time).filter(|value| *value < 1440)?))
}

fn date_of(when: i64) -> Option<NaiveDate> {
    DateTime::from_timestamp_millis(when.checked_add(TAIWAN)?).map(|value| value.date_naive())
}

fn compact(value: &str) -> String {
    value
        .nfkc()
        .filter(|character| !character.is_whitespace())
        .collect()
}

fn has_service(place: &Place, date: NaiveDate, stream: &str) -> bool {
    place
        .days
        .as_ref()
        .and_then(|days| days.get(stream))
        .is_some_and(|days| days.contains(&weekday(date)))
}

pub fn at_stop(
    region: &Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
    fixes: &[Vehicle],
    now: i64,
) -> Option<Vehicle> {
    let stream = if matches!(stream, "" | "general") {
        "garbage"
    } else {
        stream
    };
    if stream != "garbage"
        || date_of(now) != Some(date)
        || !has_service(stop, date, stream)
        || super::calendar::service_exception(
            region.calendar.as_ref(),
            stop.district.as_deref().unwrap_or_default(),
            date,
        )
        .is_some()
    {
        return None;
    }
    let snapshot = region.snapshots.get("schedule")?;
    match region.id.as_str() {
        "new-taipei" => new_taipei(region, &snapshot.records, stop, date, fixes, now),
        "taichung" => taichung(&snapshot.records, stop, date, fixes, now),
        "tainan" => tainan(region, &snapshot.records, stop, date, fixes, now),
        "chiayi-city" => chiayi_visit(region, stop, date, stream)?
            .observe(fixes, now, None)
            .map(|state| state.vehicle),
        _ => None,
    }
}

fn unique<T>(mut values: impl Iterator<Item = T>) -> Option<T> {
    let value = values.next()?;
    values.next().is_none().then_some(value)
}

fn new_taipei(
    region: &Region,
    rows: &[Place],
    stop: &Place,
    date: NaiveDate,
    fixes: &[Vehicle],
    now: i64,
) -> Option<Vehicle> {
    let route = stop.route_id.as_ref()?;
    if !region
        .live_review
        .route_relay
        .as_ref()?
        .routes
        .contains(route)
    {
        return None;
    }
    let fix = unique(fixes.iter().filter(|fix| fix.route == *route))?;
    if date_of(fix.observed_at_ms) != Some(date)
        || fix.observed_at_ms > now + MINUTE
        || now - fix.observed_at_ms > 5 * MINUTE
    {
        return None;
    }
    (new_taipei_anchor(
        rows.iter().filter(|row| {
            row.route_id.as_ref() == Some(route) && has_service(row, date, "garbage")
        }),
        fix,
        date,
        now,
    )?
    .id == stop.id)
        .then(|| fix.clone())
}

#[derive(Debug, PartialEq, Eq)]
pub struct RouteProgress {
    pub stop_id: String,
    pub sequence: u32,
    pub remaining: u32,
    pub passed: bool,
}

pub struct LineObservation {
    pub previous_stop: Option<String>,
    pub vehicle: Vehicle,
    pub progress: Option<RouteProgress>,
}

fn consecutive_fixes(prior: &Vehicle, current: &Vehicle, interval: u32) -> bool {
    let elapsed = (current.observed_at_ms - prior.observed_at_ms) as f64 / 1000.0;
    prior.id == current.id
        && prior.route == current.route
        && elapsed > 0.0
        && elapsed <= 2.0 * f64::from(interval) + 15.0
        && prior.point.distance(current.point) <= 20.0 * elapsed + 25.0
}

fn new_taipei_anchor<'a>(
    rows: impl Iterator<Item = &'a Place>,
    fix: &Vehicle,
    date: NaiveDate,
    now: i64,
) -> Option<&'a Place> {
    if date_of(fix.observed_at_ms) != Some(date)
        || fix.observed_at_ms > now + MINUTE
        || now - fix.observed_at_ms > 5 * MINUTE
    {
        return None;
    }
    let mut nearby = rows
        .filter_map(|row| {
            let place = row.point()?;
            let start = on(date, row.time.as_deref()?)?;
            let distance = fix.point.distance(place);
            ((fix.observed_at_ms - start).abs() <= 10 * MINUTE && distance <= 50.0)
                .then_some((row, distance))
        })
        .collect::<Vec<_>>();
    nearby.sort_by(|a, b| a.1.total_cmp(&b.1));
    let (first, distance) = nearby.first()?;
    (*distance <= 35.0
        && nearby
            .get(1)
            .is_none_or(|(_, second)| second - distance >= 15.0))
    .then_some(*first)
}

struct ReviewedLine<'a> {
    route: &'a str,
    stops: Vec<&'a Place>,
    opens: i64,
    closes: i64,
}

fn reviewed_line<'a>(
    region: &'a Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
) -> Option<ReviewedLine<'a>> {
    if region.id != "new-taipei" || !matches!(stream, "" | "garbage" | "general") {
        return None;
    }
    let relay = region.live_review.route_relay.as_ref()?;
    let route = relay
        .routes
        .iter()
        .find(|route| stop.route_id.as_ref() == Some(*route))?;
    if route.len() != 6 || !route.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let day = relay.reviewed_weekday.filter(|day| (1..=7).contains(day))?;
    let mut all: Vec<_> = region
        .snapshots
        .get("schedule")?
        .records
        .iter()
        .filter(|row| {
            row.route_id.as_ref() == Some(route)
                && row.run == stop.run
                && row.time_basis.as_deref() != Some("superseded")
        })
        .collect();
    all.sort_by(|a, b| a.sequence.cmp(&b.sequence).then(a.time.cmp(&b.time)));
    let reported = region
        .daily_routes
        .as_ref()
        .is_some_and(|routes| routes.reported_streams.is_some());
    let stops: Vec<_> = all
        .iter()
        .copied()
        .filter(|row| {
            crate::visits::eligible(
                row,
                date,
                "garbage",
                &[],
                region.calendar.as_ref(),
                reported,
            )
        })
        .collect();
    let original = all.iter().filter(|row| {
        row.days
            .as_ref()
            .and_then(|days| days.get("garbage"))
            .is_some_and(|days| days.contains(&day))
    });
    if !original
        .map(|row| &row.id)
        .eq(stops.iter().map(|row| &row.id))
        || !stops.iter().any(|row| row.id == stop.id)
    {
        return None;
    }
    let opens = stops
        .iter()
        .map(|row| on(date, row.time.as_deref()?))
        .collect::<Option<Vec<_>>>()?
        .into_iter()
        .min()?
        - 15 * MINUTE;
    let closes = stops
        .iter()
        .map(|row| on(date, row.end_time.as_deref().or(row.time.as_deref())?))
        .collect::<Option<Vec<_>>>()?
        .into_iter()
        .max()?
        + 15 * MINUTE;
    Some(ReviewedLine {
        route,
        stops,
        opens,
        closes,
    })
}

pub fn new_taipei_route(
    region: &Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
    now: i64,
) -> Option<String> {
    let line = reviewed_line(region, stop, date, stream)?;
    (date_of(now) == Some(date) && (line.opens..=line.closes).contains(&now))
        .then(|| line.route.to_owned())
}

#[derive(Deserialize)]
struct LineReport {
    source: String,
    route_id: String,
    retrieved_at: DateTime<chrono::FixedOffset>,
    state: String,
    vehicles: Vec<LineFix>,
    previous_report: Option<Box<LineReport>>,
}

#[derive(Deserialize)]
struct LineFix {
    plate: String,
    lat: f64,
    lon: f64,
    observed_at: DateTime<chrono::FixedOffset>,
}

fn line_vehicle(
    report: &LineReport,
    route: &str,
    stops: &[&Place],
    date: NaiveDate,
    now: i64,
) -> Option<Vehicle> {
    let retrieved = report.retrieved_at.timestamp_millis();
    if report.source != "new-taipei-truck-positions"
        || report.route_id != route
        || report.state != "reporting"
        || date_of(retrieved) != Some(date)
        || retrieved > now + MINUTE
        || now - retrieved >= 5 * MINUTE
    {
        return None;
    }
    let [fix] = report.vehicles.as_slice() else {
        return None;
    };
    let when = fix.observed_at.timestamp_millis();
    let point = Point {
        lat: fix.lat,
        lon: fix.lon,
    };
    if fix.plate.trim().is_empty()
        || !point.valid()
        || date_of(when) != Some(date)
        || when > retrieved.min(now) + MINUTE
        || now - when > 10 * MINUTE
        || !stops.iter().any(|row| {
            row.point()
                .is_some_and(|location| location.distance(point) <= 100.0)
                && row
                    .time
                    .as_deref()
                    .and_then(|time| on(date, time))
                    .is_some_and(|time| (time - when).abs() <= 15 * MINUTE)
        })
    {
        return None;
    }
    Some(Vehicle {
        id: fix.plate.clone(),
        route: route.into(),
        address: String::new(),
        point,
        observed_at_ms: when,
    })
}

pub fn new_taipei_line_observation(
    region: &Region,
    target: &Place,
    date: NaiveDate,
    stream: &str,
    data: &[u8],
    now: i64,
) -> Option<LineObservation> {
    let line = reviewed_line(region, target, date, stream)?;
    if date_of(now) != Some(date) || !(line.opens..=line.closes).contains(&now) {
        return None;
    }
    let report: LineReport = serde_json::from_slice(data).ok()?;
    let vehicle = line_vehicle(&report, line.route, &line.stops, date, now)?;
    let progress = (|| {
        let earlier = report.previous_report.as_ref()?;
        let prior_retrieved = earlier.retrieved_at.timestamp_millis();
        if !(1..=615_000).contains(&(report.retrieved_at.timestamp_millis() - prior_retrieved)) {
            return None;
        }
        let prior = line_vehicle(earlier, line.route, &line.stops, date, prior_retrieved)?;
        let before = new_taipei_anchor(line.stops.iter().copied(), &prior, date, prior_retrieved)?;
        let latest = new_taipei_anchor(line.stops.iter().copied(), &vehicle, date, now)?;
        if !consecutive_fixes(&prior, &vehicle, 300)
            || prior.point.distance(vehicle.point) < 30.0
            || before.point()?.distance(latest.point()?) < 30.0
        {
            return None;
        }
        let first = *line.stops.first()?;
        if line.stops.len() < 2
            || !line.stops.iter().all(|row| {
                row.district == first.district
                    && row.route == first.route
                    && row.sequence.is_some_and(|sequence| sequence > 0)
            })
            || !line
                .stops
                .windows(2)
                .all(|pair| pair[0].sequence < pair[1].sequence && pair[0].time <= pair[1].time)
        {
            return None;
        }
        progress_between(&line.stops, before, latest, target)
    })();
    Some(LineObservation {
        vehicle,
        progress,
        previous_stop: None,
    })
}

fn progress_between(
    stops: &[&Place],
    before: &Place,
    latest: &Place,
    target: &Place,
) -> Option<RouteProgress> {
    let prior = stops.iter().position(|row| row.id == before.id)?;
    let current = stops.iter().position(|row| row.id == latest.id)?;
    let selected = stops.iter().position(|row| row.id == target.id)?;
    if current <= prior {
        return None;
    }
    Some(RouteProgress {
        stop_id: latest.id.clone(),
        sequence: latest.sequence?,
        remaining: selected.saturating_sub(current) as u32,
        passed: current > selected,
    })
}

fn taichung(
    rows: &[Place],
    stop: &Place,
    date: NaiveDate,
    fixes: &[Vehicle],
    now: i64,
) -> Option<Vehicle> {
    let located = |row: &Place| {
        row.point_basis.as_deref() == Some("house_number")
            && row.point_source_url.as_deref() == Some("https://data.gov.tw/dataset/177460")
            && row.point().is_some()
    };
    if !stop.id.starts_with("taichung-") || !located(stop) {
        return None;
    }
    let plate = stop.scheduled_plate.as_ref()?;
    let district = stop.district.as_ref()?;
    let village = stop.village.as_ref()?;
    let start = on(date, stop.time.as_deref()?)?;
    let end = on(date, stop.end_time.as_deref()?)?;
    if start > end || now < start - 2 * MINUTE || now >= end + 2 * MINUTE {
        return None;
    }
    let fix = unique(fixes.iter().filter(|fix| &fix.id == plate))?;
    let when = fix.observed_at_ms;
    if when < start - 2 * MINUTE
        || when >= end + 2 * MINUTE
        || when > now
        || now - when >= 8 * MINUTE
        || date_of(when) != Some(date)
        || compact(&fix.address).replacen("台中市", "臺中市", 1)
            != format!("臺中市{district}{village}")
        || fix.point.distance(stop.point()?) > 100.0
    {
        return None;
    }
    let match_row = unique(
        rows.iter()
            .filter(|row| {
                row.district.as_ref() == Some(district)
                    && row.village.as_ref().is_none_or(|value| value == village)
                    && has_service(row, date, "garbage")
                    && (row.scheduled_plate.as_ref() == Some(plate) || row.addr == stop.addr)
            })
            .filter(|row| {
                let Some(start) = row.time.as_deref().and_then(|time| on(date, time)) else {
                    return true;
                };
                let end = row
                    .end_time
                    .as_deref()
                    .and_then(|time| on(date, time))
                    .unwrap_or(start + 10 * MINUTE);
                when >= start - 2 * MINUTE
                    && when < end + 2 * MINUTE
                    && (!located(row)
                        || row
                            .point()
                            .is_some_and(|point| fix.point.distance(point) <= 100.0))
            }),
    )?;
    (match_row.id == stop.id).then(|| fix.clone())
}

struct AssignedVisit<'a> {
    row: &'a Place,
    point: Point,
    start: i64,
    end: i64,
}

fn tainan_trip<'a>(
    region: &'a Region,
    rows: &'a [Place],
    stop: &Place,
    date: NaiveDate,
) -> Option<(&'a Assignment, Vec<AssignedVisit<'a>>)> {
    let valid = |trip: &&Assignment| {
        trip.enabled
            && date >= trip.reviewed
            && date <= trip.review_until
            && trip.weekdays.contains(&weekday(date))
            && !trip.plate.trim().is_empty()
            && !trip.visits.is_empty()
            && trip
                .visits
                .iter()
                .all(|visit| on(date, &visit.start).is_some() && on(date, &visit.end).is_some())
    };
    let trips = region.live_review.assigned_trips.iter().filter(valid);
    let trip = unique(trips.clone().filter(|trip| {
        stop.route_id.as_ref() == Some(&trip.route_id)
            && stop.district.as_ref() == Some(&trip.district)
            && trip.visits.iter().any(|visit| visit.stop == stop.id)
    }))?;
    let bounds = |trip: &Assignment| {
        Some((
            on(date, &trip.visits.first()?.start)?,
            on(date, &trip.visits.last()?.end)?,
        ))
    };
    let (starts, ends) = bounds(trip)?;
    if trips
        .filter(|other| !std::ptr::eq(trip, *other) && trip.plate == other.plate)
        .any(|other| {
            bounds(other).is_some_and(|(a, b)| a <= ends + 4 * MINUTE && starts <= b + 4 * MINUTE)
        })
    {
        return None;
    }
    let mut visits = Vec::new();
    let mut previous_end = None;
    for (offset, visit) in trip.visits.iter().enumerate() {
        let sequence = trip.first_sequence.checked_add(offset as u32)?;
        let row = unique(rows.iter().filter(|row| {
            row.sequence == Some(sequence)
                && row.route_id.as_ref() == Some(&trip.route_id)
                && row.district.as_ref() == Some(&trip.district)
        }))?;
        let start = on(date, &visit.start)?;
        let end = on(date, &visit.end)?;
        let point = row.point()?;
        let address = compact(&visit.address);
        if row.id != visit.stop
            || row.time.as_ref() != Some(&visit.start)
            || start > end
            || previous_end.is_some_and(|previous| previous > start)
            || address.is_empty()
            || !compact(row.addr.as_deref()?).contains(&address)
            || !has_service(row, date, "garbage")
            || point.distance(Point {
                lat: visit.lat,
                lon: visit.lon,
            }) > 15.0
        {
            return None;
        }
        previous_end = Some(end);
        visits.push(AssignedVisit {
            row,
            point,
            start,
            end,
        });
    }
    Some((trip, visits))
}

fn tainan_anchor<'a>(
    visits: &'a [AssignedVisit],
    date: NaiveDate,
    fix: &Vehicle,
) -> Option<&'a Place> {
    if date_of(fix.observed_at_ms) != Some(date) {
        return None;
    }
    let visit = unique(
        visits
            .iter()
            .filter(|visit| fix.point.distance(visit.point) <= 60.0),
    )?;
    (fix.observed_at_ms >= visit.start - 2 * MINUTE && fix.observed_at_ms < visit.end + 2 * MINUTE)
        .then_some(visit.row)
}

fn tainan(
    region: &Region,
    rows: &[Place],
    stop: &Place,
    date: NaiveDate,
    fixes: &[Vehicle],
    now: i64,
) -> Option<Vehicle> {
    let (trip, visits) = tainan_trip(region, rows, stop, date)?;
    let fix = unique(fixes.iter().filter(|fix| fix.id == trip.plate))?;
    let when = fix.observed_at_ms;
    (when <= now && now - when <= 2 * MINUTE && tainan_anchor(&visits, date, fix)?.id == stop.id)
        .then(|| fix.clone())
}

pub fn tainan_line_observation(
    region: &Region,
    target: &Place,
    date: NaiveDate,
    stream: &str,
    reports: &[Vec<Vehicle>],
    interval: u32,
    now: i64,
) -> Option<LineObservation> {
    if region.id != "tainan"
        || !matches!(stream, "" | "general" | "garbage")
        || date_of(now) != Some(date)
        || !crate::visits::eligible(
            target,
            date,
            "garbage",
            &[],
            region.calendar.as_ref(),
            false,
        )
    {
        return None;
    }
    let (trip, visits) = tainan_trip(
        region,
        &region.snapshots.get("schedule")?.records,
        target,
        date,
    )?;
    if now < visits.first()?.start - 2 * MINUTE || now >= visits.last()?.end + 2 * MINUTE {
        return None;
    }
    let fix_in = |rows: &[Vehicle]| unique(rows.iter().filter(|fix| fix.id == trip.plate)).cloned();
    let (last, earlier) = reports.split_last()?;
    let vehicle = fix_in(last)?;
    if vehicle.observed_at_ms > now || now - vehicle.observed_at_ms > 2 * MINUTE {
        return None;
    }
    let visit = tainan_anchor(&visits, date, &vehicle)?;
    let mut newer = vehicle.clone();
    for report in earlier.iter().rev() {
        let Some(prior) = fix_in(report) else { break };
        if prior.observed_at_ms == newer.observed_at_ms
            && prior.point.lat == newer.point.lat
            && prior.point.lon == newer.point.lon
            && prior.route == newer.route
        {
            continue;
        }
        let Some(previous) = tainan_anchor(&visits, date, &prior) else {
            break;
        };
        let current_sequence = visit.sequence?;
        let previous_sequence = previous.sequence?;
        if !consecutive_fixes(&prior, &newer, interval.min(450))
            || previous_sequence > current_sequence
        {
            return None;
        }
        if current_sequence - previous_sequence > 1 {
            break;
        }
        if current_sequence != previous_sequence {
            let stops = visits.iter().map(|visit| visit.row).collect::<Vec<_>>();
            let progress = if trip.ordered_progress == Some(false) {
                None
            } else {
                progress_between(&stops, previous, visit, target)
            };
            return Some(LineObservation {
                vehicle,
                progress,
                previous_stop: previous.addr.clone(),
            });
        }
        newer = prior;
    }
    Some(LineObservation {
        previous_stop: None,
        vehicle,
        progress: None,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CrossingPosition {
    Near,
    North,
    South,
    Street,
}

pub struct ChiayiSighting {
    pub vehicle: Vehicle,
    pub crossing: Option<CrossingPosition>,
    pub southbound: bool,
}

struct ChiayiVisit<'a> {
    trip: &'a ChiayiTrip,
    stop: &'a ChiayiStop,
    street: bool,
    open: i64,
    close: i64,
}

fn chiayi_visit<'a>(
    region: &'a Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
) -> Option<ChiayiVisit<'a>> {
    if region.id != "chiayi-city"
        || !matches!(stream, "" | "garbage" | "general")
        || !has_service(stop, date, "garbage")
        || super::calendar::service_exception(
            region.calendar.as_ref(),
            stop.district.as_deref().unwrap_or_default(),
            date,
        )
        .is_some()
    {
        return None;
    }
    let review = &region.live_review;
    let (trip, street) = unique(
        [
            (&review.chiayi_trip, false),
            (&review.chiayi_street_trip, true),
        ]
        .into_iter()
        .filter_map(|(trip, street)| trip.as_ref().map(|trip| (trip, street)))
        .filter(|(trip, _)| {
            stop.route_id.as_ref() == Some(&trip.route_id)
                && stop.route.as_ref() == Some(&trip.route_label)
                && stop.source_url.as_ref() == Some(&trip.source_url)
                && date >= trip.reviewed
                && date <= trip.review_until
        }),
    )?;
    let target = trip.stops.iter().find(|row| {
        row.id == stop.id
            && stop.addr.as_ref() == Some(&row.addr)
            && stop.time.as_ref() == Some(&row.time)
    })?;
    let start = on(date, &target.time)?;
    let open = if street {
        let (lat, lon) = target.point?;
        if !trip.enabled
            || !trip.weekdays.contains(&weekday(date))
            || stop.sequence != target.sequence
            || stop.district != trip.district
            || stop.point_basis.as_deref() != Some("road_intersection")
            || stop.point_source_url.as_ref() != Some(trip.sources.first()?)
            || stop.lat != Some(lat)
            || stop.lon != Some(lon)
        {
            return None;
        }
        on(date, &trip.stops.first()?.time)?
    } else {
        start - 10 * MINUTE
    };
    Some(ChiayiVisit {
        trip,
        stop: target,
        street,
        open,
        close: start + 10 * MINUTE,
    })
}

impl ChiayiVisit<'_> {
    fn related(&self, fix: &Vehicle) -> bool {
        fix.id == self.trip.plate || fix.route == self.trip.service
    }

    fn assigned(&self, fix: &Vehicle) -> bool {
        fix.id == self.trip.plate && fix.route == self.trip.service && fix.point.valid()
    }

    fn on_reviewed_street(&self, fix: &Vehicle) -> Option<()> {
        let trip = self.trip;
        let (latitude, longitude) = trip.entry_point?;
        let last = trip.stops.last()?.point?.0;
        let label = compact(&fix.address);
        let district = trip.district.as_deref()?;
        let near = |(lat, lon)| fix.point.distance(Point { lat, lon }) <= 30.0;
        let entry = near((latitude, longitude))
            && label == format!("嘉義市{district}縣159{}", trip.entrance.as_deref()?);
        let along = label == format!("嘉義市{district}{}", trip.street.as_deref()?)
            && (last..=latitude).contains(&fix.point.lat)
            && (trip.street_points.iter().copied().any(near)
                || trip.stops.iter().filter_map(|row| row.point).any(near));
        (entry || along).then_some(())
    }

    fn observe(
        &self,
        fixes: &[Vehicle],
        now: i64,
        previous: Option<&Vehicle>,
    ) -> Option<ChiayiSighting> {
        let fix = unique(fixes.iter().filter(|fix| self.related(fix)))?;
        let when = fix.observed_at_ms;
        if !(self.open..self.close).contains(&now)
            || !(self.open..self.close).contains(&when)
            || when > now
            || now - when >= 8 * MINUTE
            || !self.assigned(fix)
        {
            return None;
        }
        if !self.street {
            let near = self
                .stop
                .points
                .iter()
                .any(|&(lat, lon)| fix.point.distance(Point { lat, lon }) <= 30.0);
            return (near && self.stop.locality.as_ref() == Some(&compact(&fix.address))).then(
                || ChiayiSighting {
                    vehicle: fix.clone(),
                    crossing: None,
                    southbound: false,
                },
            );
        }
        self.on_reviewed_street(fix)?;
        let (lat, lon) = self.stop.point?;
        let offset = (fix.point.lat - lat) * 111200.0;
        let crossing = if fix.point.distance(Point { lat, lon }) <= 40.0 {
            CrossingPosition::Near
        } else if offset > 40.0 {
            CrossingPosition::North
        } else if offset < -40.0 {
            CrossingPosition::South
        } else {
            CrossingPosition::Street
        };
        let mut state = ChiayiSighting {
            vehicle: fix.clone(),
            crossing: Some(crossing),
            southbound: false,
        };
        if let Some(prior) = previous.filter(|fix| {
            self.assigned(fix)
                && fix.observed_at_ms >= self.open
                && self.on_reviewed_street(fix).is_some()
        }) {
            let gap = when - prior.observed_at_ms;
            let travelled = fix.point.distance(prior.point);
            if gap < 0 || (gap == 0 && travelled > 0.0) {
                return None;
            }
            if (1..=7 * MINUTE).contains(&gap) {
                let south = (prior.point.lat - fix.point.lat) * 111200.0;
                if south < -30.0
                    || travelled > 700.0
                    || travelled > 8.0 * gap as f64 / 1000.0 + 10.0
                {
                    return None;
                }
                state.southbound = south > 40.0;
            }
        }
        Some(state)
    }
}

pub fn chiayi_sighting(
    region: &Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
    reports: &[Vec<Vehicle>],
    now: i64,
) -> Option<ChiayiSighting> {
    if date_of(now) != Some(date) {
        return None;
    }
    let visit = chiayi_visit(region, stop, date, stream)?;
    let mut prior: Option<ChiayiSighting> = None;
    let mut rejected = i64::MIN;
    for rows in reports {
        let relevant = rows
            .iter()
            .filter(|fix| visit.related(fix) && fix.observed_at_ms <= now);
        let timestamp = relevant.clone().map(|fix| fix.observed_at_ms).max();
        let state = timestamp
            .and_then(|time| visit.observe(rows, time, prior.as_ref().map(|state| &state.vehicle)));
        match state {
            Some(state) if state.vehicle.observed_at_ms > rejected => {
                if prior.as_ref().is_none_or(|previous| {
                    previous.vehicle.observed_at_ms != state.vehicle.observed_at_ms
                }) {
                    prior = Some(state);
                }
            }
            _ => {
                rejected = rejected.max(
                    timestamp
                        .into_iter()
                        .chain(prior.take().map(|state| state.vehicle.observed_at_ms))
                        .max()
                        .unwrap_or(i64::MIN),
                );
            }
        }
    }
    prior.filter(|state| {
        (visit.open..visit.close).contains(&now) && now - state.vehicle.observed_at_ms < 8 * MINUTE
    })
}

pub struct CityEstimate {
    pub start: String,
    pub end: String,
    pub expires_ms: i64,
}

mod kaohsiung;
pub use kaohsiung::{city_estimate, AssignmentIssue, CityAssessment, CityReceipt, CitySnapshot};

struct EstimatePeriod<'a, 's> {
    stream: &'s str,
    scope: Option<&'a CityScope>,
    route_stops: Vec<&'a Place>,
    opens: i64,
    closes: i64,
}

fn estimate_period<'a, 's>(
    region: &'a Region,
    stop: &Place,
    date: NaiveDate,
    stream: &'s str,
) -> Option<EstimatePeriod<'a, 's>> {
    let stream = if matches!(stream, "" | "general") {
        "garbage"
    } else {
        stream
    };
    let reported = region
        .daily_routes
        .as_ref()
        .is_some_and(|daily| daily.reported_streams.is_some());
    if region.id != "kaohsiung"
        || !matches!(stream, "garbage" | "recycling")
        || !crate::visits::eligible(stop, date, stream, &[], region.calendar.as_ref(), reported)
    {
        return None;
    }
    let route = stop.route_id.as_ref()?;
    let explicit = region.live_review.arrival_routes.contains(route);
    let scope = if explicit {
        if region
            .live_review
            .arrival_streams
            .get(route)
            .is_some_and(|allowed| !allowed.iter().any(|key| key == stream))
        {
            return None;
        }
        None
    } else {
        Some(unique(
            region
                .live_review
                .city_estimate_scopes
                .iter()
                .filter(|scope| {
                    route == &scope.route
                        && scope.stream == stream
                        && scope.weekday == weekday(date)
                        && scope.reviewed_on.is_none_or(|reviewed| date >= reviewed)
                        && scope.visits.contains(&stop.id)
                }),
        )?)
    };
    let route_stops = region
        .snapshots
        .get("schedule")?
        .records
        .iter()
        .filter(|row| {
            row.route_id.as_ref() == Some(route)
                && row.run == stop.run
                && row.district == stop.district
                && row.responsibility == stop.responsibility
                && row.time_basis.as_deref() != Some("superseded")
        })
        .collect::<Vec<_>>();
    if !route_stops.iter().any(|row| row.id == stop.id) {
        return None;
    }
    let (mut first, mut last) = (
        on(date, stop.time.as_deref()?)?,
        on(date, stop.end_time.as_deref()?)?,
    );
    if explicit && stop.route_complete != Some(false) && stop.route_order_known != Some(false) {
        for row in &route_stops {
            if crate::visits::eligible(row, date, stream, &[], region.calendar.as_ref(), reported) {
                first = first.min(on(date, row.time.as_deref()?)?);
                last = last.max(on(date, row.end_time.as_deref()?)?);
            }
        }
    }
    (last >= first).then_some(EstimatePeriod {
        stream,
        scope,
        route_stops,
        opens: first - 60 * MINUTE,
        closes: last + 30 * MINUTE,
    })
}

/// One representative eligible visit per reviewed route, even before its live polling window.
pub fn reviewed_previews<'a>(
    region: &'a Region,
    date: NaiveDate,
    stream: &str,
    district: &str,
    route: &str,
    days: &[u8],
    minute: u16,
) -> Vec<&'a Place> {
    use std::collections::BTreeMap;
    let Some(snapshot) = region.snapshots.get("schedule") else {
        return vec![];
    };
    let reported = region
        .daily_routes
        .as_ref()
        .is_some_and(|r| r.reported_streams.is_some());
    let mut matches: BTreeMap<&str, (u16, &Place)> = BTreeMap::new();
    let review = &region.live_review;
    for row in &snapshot.records {
        let Some(id) = row.route_id.as_deref() else {
            continue;
        };
        if (!district.is_empty() && row.district.as_deref() != Some(district))
            || (!route.is_empty() && id != route)
        {
            continue;
        }
        let supported = match region.id.as_str() {
            "kaohsiung" => {
                (review.arrival_routes.iter().any(|r| r == id)
                    || review.city_estimate_scopes.iter().any(|s| s.route == id))
                    && estimate_period(region, row, date, stream).is_some()
            }
            "new-taipei" => {
                review
                    .route_relay
                    .as_ref()
                    .is_some_and(|r| r.routes.iter().any(|r| r == id))
                    && reviewed_line(region, row, date, stream).is_some()
            }
            "chiayi-city" => chiayi_visit(region, row, date, stream).is_some(),
            "tainan" => {
                matches!(stream, "" | "general" | "garbage")
                    && review
                        .assigned_trips
                        .iter()
                        .any(|t| t.route_id == id && t.visits.iter().any(|v| v.stop == row.id))
                    && tainan_trip(region, &snapshot.records, row, date).is_some()
            }
            _ => return vec![],
        };
        if !supported
            || !crate::visits::eligible(row, date, stream, days, region.calendar.as_ref(), reported)
        {
            continue;
        }
        let Some(start) = row
            .time
            .as_deref()
            .and_then(crate::visits::timetable_minute)
        else {
            continue;
        };
        let end = row
            .end_time
            .as_deref()
            .and_then(crate::visits::timetable_minute)
            .unwrap_or(start);
        let distance = if end < minute {
            minute - end
        } else {
            start.saturating_sub(minute)
        };
        if matches.get(id).is_none_or(|(old, _)| distance < *old) {
            matches.insert(id, (distance, row));
        }
    }
    matches.into_values().map(|(_, row)| row).collect()
}

pub fn city_estimate_active(
    region: &Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
    now: i64,
) -> bool {
    date_of(now) == Some(date)
        && estimate_period(region, stop, date, stream)
            .is_some_and(|period| (period.opens..=period.closes).contains(&now))
}
