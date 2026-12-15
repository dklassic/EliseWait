use super::{
    consecutive_fixes, date_of, estimate_period, has_service, on, progress_between, unique,
    CityEstimate, LineObservation, Place, Region, Vehicle, MINUTE, TAIWAN,
};
use chrono::{DateTime, NaiveDate};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::LazyLock};

type Key = [String; 4];
type Visits = BTreeMap<Key, Option<ReportedVisit>>;
type Span = (i64, i64);

pub struct CityReceipt {
    pub started: i64,
    pub received: i64,
    pub response_date: Option<String>,
    pub response_age: Option<String>,
}

pub struct CitySnapshot {
    runs: BTreeMap<Key, Visits>,
    assignments: BTreeMap<String, BTreeMap<Key, Span>>,
    date: NaiveDate,
    receipt: CityReceipt,
}

struct ReportedVisit {
    plate: String,
    estimate: Option<Span>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum AssignmentIssue {
    Ambiguous,
    Unassigned,
}

#[derive(Default)]
pub struct CityAssessment {
    pub assignment_issue: Option<AssignmentIssue>,
    pub estimate: Option<CityEstimate>,
    pub observation: Option<LineObservation>,
    pub prediction: Option<CityEstimate>,
    pub previous_stop: Option<String>,
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default().trim()
}

fn key(fields: [&str; 4]) -> Key {
    fields.map(str::to_owned)
}

fn run_key(stop: &Place, stream: &str) -> Option<Key> {
    Some(key([
        stop.district.as_deref()?,
        stop.responsibility.as_deref()?,
        stop.run.as_deref()?,
        if stream == "garbage" {
            "垃圾"
        } else {
            "資收"
        },
    ]))
}

fn visit_key(stop: &Place) -> Key {
    key([
        stop.village.as_deref().unwrap_or_default(),
        stop.addr.as_deref().unwrap_or_default(),
        stop.time.as_deref().unwrap_or_default(),
        stop.end_time.as_deref().unwrap_or_default(),
    ])
}

fn window(date: NaiveDate, start: &str, end: &str) -> Option<Span> {
    let (start, end) = (on(date, start)?, on(date, end)?);
    (start <= end).then_some((start, end))
}

fn clock(when: i64) -> Option<String> {
    Some(
        DateTime::from_timestamp_millis(when.checked_add(TAIWAN)?)?
            .format("%H:%M")
            .to_string(),
    )
}

impl CitySnapshot {
    pub fn new(data: &Value, receipt: CityReceipt) -> Option<Self> {
        let date = date_of(receipt.started)?;
        if data["success"] != true
            || data["errorCode"] != 0
            || receipt.received < receipt.started
            || date_of(receipt.received) != Some(date)
        {
            return None;
        }
        let rows = data["data"].as_array()?;
        let mut runs = BTreeMap::<Key, Visits>::new();
        let mut assignments = BTreeMap::<String, BTreeMap<Key, Span>>::new();
        for row in rows {
            let labels = ["area", "area_name", "trips_name", "task"].map(|field| text(&row[field]));
            let start = text(&row["today_s"]);
            let end = text(&row["today_e"]);
            let Some((first, last)) = window(date, start, end) else {
                continue;
            };
            if labels.contains(&"") {
                continue;
            }
            let run = key(labels);
            let plate = text(&row["car_licence"]);
            let estimate = window(date, text(&row["estime_s"]), text(&row["estime_e"]));
            if !plate.is_empty() {
                let (a, b) = estimate.unwrap_or((first, last));
                let span = assignments
                    .entry(plate.to_owned())
                    .or_default()
                    .entry(run.clone())
                    .or_insert((first, last));
                span.0 = span.0.min(first.min(a));
                span.1 = span.1.max(last.max(b));
            }
            let visit = key([text(&row["village"]), text(&row["caption"]), start, end]);
            runs.entry(run)
                .or_default()
                .entry(visit)
                .and_modify(|record| *record = None)
                .or_insert_with(|| {
                    Some(ReportedVisit {
                        plate: plate.into(),
                        estimate,
                    })
                });
        }
        (rows.is_empty() || !runs.is_empty()).then_some(Self {
            runs,
            assignments,
            date,
            receipt,
        })
    }

    fn expires(&self, interval: u32) -> Option<i64> {
        let limit = i64::from(interval) * 1000;
        let mut expiry = self.receipt.started + limit;
        if let Some(header) = &self.receipt.response_date {
            let date = DateTime::parse_from_rfc2822(header)
                .ok()?
                .timestamp_millis();
            if date_of(date) != Some(self.date) || date > self.receipt.received + MINUTE {
                return None;
            }
            expiry = expiry.min(date + limit);
        }
        if let Some(header) = &self.receipt.response_age {
            let age = header.trim().parse::<f64>().ok()?;
            if !age.is_finite() || age < 0.0 || age * 1000.0 >= limit as f64 {
                return None;
            }
            expiry = expiry.min(self.receipt.received + limit - (age * 1000.0).floor() as i64);
        }
        Some(expiry)
    }

    pub fn assess(
        &self,
        region: &Region,
        stop: &Place,
        date: NaiveDate,
        stream: &str,
        reports: &[Vec<Vehicle>],
        now: i64,
    ) -> Option<CityAssessment> {
        let period = estimate_period(region, stop, date, stream)?;
        let expiry = self
            .expires(region.live_review.estimates.as_ref()?.min_interval_seconds)?
            .min(period.closes + 1);
        if self.date != date
            || date_of(now) != Some(date)
            || now < period.opens
            || now < self.receipt.received
            || now >= expiry
        {
            return None;
        }
        let run = run_key(stop, period.stream)?;
        let visits = self.runs.get(&run);
        let recycle_run = run_key(stop, "recycling")?;
        if self.runs.get(&recycle_run).is_some_and(|recycling| {
            period.route_stops.iter().any(|row| {
                !has_service(row, date, "recycling") && recycling.contains_key(&visit_key(row))
            })
        }) {
            return None;
        }
        let target_key = visit_key(stop);
        let issue = |assignment_issue| {
            Some(CityAssessment {
                assignment_issue: Some(assignment_issue),
                ..CityAssessment::default()
            })
        };
        let row = visits.and_then(|visits| visits.get(&target_key));
        if matches!(row, Some(None))
            || unique(
                period
                    .route_stops
                    .iter()
                    .filter(|row| visit_key(row) == target_key),
            )
            .is_none()
        {
            return issue(AssignmentIssue::Ambiguous);
        }
        let Some(target) = row
            .and_then(Option::as_ref)
            .filter(|row| !row.plate.is_empty())
        else {
            return issue(AssignmentIssue::Unassigned);
        };
        let visits = visits?;
        let spans = self.assignments.get(&target.plate)?;
        let scheduled = window(date, stop.time.as_deref()?, stop.end_time.as_deref()?)?;
        let plausible = target.estimate.filter(|&(start, end)| {
            start >= scheduled.0 - 60 * MINUTE && end <= scheduled.1 + 60 * MINUTE
        });
        if let Some(scope) = period.scope {
            if scope.plate != target.plate || scope.source_route != run[..3].join("-") {
                return None;
            }
            let (first, last) = plausible?;
            let own = spans.get(&run)?;
            if first < own.0 || last > own.1 || interferes(spans, &run, first, last) {
                return None;
            }
        }
        let estimate = plausible
            .filter(|&(_, end)| end + MINUTE > now)
            .and_then(|(start, end)| {
                Some(CityEstimate {
                    start: clock(start)?,
                    end: clock(end)?,
                    expires_ms: expiry.min(end + MINUTE),
                })
            });
        let mut result = CityAssessment {
            estimate,
            observation: None,
            prediction: None,
            previous_stop: None,
            assignment_issue: None,
        };
        if period.scope.is_some() || stop.route_id.is_none() {
            return Some(result);
        }
        let Some(gps) = region
            .fleet
            .as_ref()
            .filter(|feed| feed.adapter == "kaohsiung_positions")
        else {
            return Some(result);
        };
        let interval = gps.min_interval_seconds;
        let trail = history(reports, &target.plate, now, interval);
        let Some(latest) = trail.last().copied() else {
            return Some(result);
        };
        let matching = Matching {
            date,
            visits,
            spans,
            run: &run,
            interval,
        };
        if !matching.assigned(latest.observed_at_ms) {
            return Some(result);
        }
        if stop.route_order_known == Some(false) || stop.route_complete == Some(false) {
            let (start, end) = target.estimate.unwrap_or(scheduled);
            if start >= scheduled.0 - 60 * MINUTE
                && end <= scheduled.1 + 60 * MINUTE
                && (start..end + MINUTE).contains(&latest.observed_at_ms)
                && now < end + MINUTE
                && visits
                    .values()
                    .all(|row| row.as_ref().is_some_and(|row| row.plate == target.plate))
                && unique(period.route_stops.iter().filter(|row| {
                    row.point()
                        .is_some_and(|point| latest.point.distance(point) <= 45.0)
                }))
                .is_some_and(|row| row.id == stop.id)
            {
                result.observation = Some(LineObservation {
                    previous_stop: None,
                    vehicle: latest.clone(),
                    progress: None,
                });
            }
            return Some(result);
        }
        let mut route = period.route_stops;
        route.sort_by_key(|row| row.sequence);
        let Some(ordered) = matching.ordered(&route, period.stream, &target.plate) else {
            return Some(result);
        };
        let Some(selected) = ordered.iter().position(|row| row.id == stop.id) else {
            return Some(result);
        };
        let street_pilot = stop.route_id.as_deref() == Some("鼓山區-三-1")
            && period.stream == "garbage"
            && !latest.route.is_empty();
        if let Some(position) = matching.progress(&ordered, &trail, selected, street_pilot, true) {
            result.observation = Some(LineObservation {
                previous_stop: None,
                vehicle: latest.clone(),
                progress: position.progress,
            });
            result.previous_stop = position.previous_stop.map(str::to_owned);
            if result.estimate.is_none() {
                if let Some((anchor, observed)) = position.dwell {
                    result.prediction = prediction(
                        &region.live_review.arrival_models,
                        &route,
                        period.stream,
                        date,
                        anchor,
                        stop,
                        observed,
                        now,
                    );
                }
            }
        }
        Some(result)
    }
}

fn interferes(spans: &BTreeMap<Key, Span>, own: &Key, start: i64, end: i64) -> bool {
    spans.iter().any(|(run, &(first, last))| {
        run != own && end >= first - 2 * MINUTE && start <= last + 2 * MINUTE
    })
}

fn history<'a>(
    reports: &'a [Vec<Vehicle>],
    plate: &str,
    now: i64,
    interval: u32,
) -> Vec<&'a Vehicle> {
    let mut trail = Vec::new();
    let mut newest: Option<&Vehicle> = None;
    for rows in reports {
        let Some(fix) = unique(rows.iter().filter(|fix| fix.id == plate)) else {
            trail.clear();
            continue;
        };
        if fix.observed_at_ms < now - 6 * MINUTE || fix.observed_at_ms > now {
            trail.clear();
            continue;
        }
        if newest.is_none_or(|prior| fix.observed_at_ms > prior.observed_at_ms) {
            newest = Some(fix);
            trail.push(fix);
        } else if newest.is_some_and(|prior| {
            fix.observed_at_ms < prior.observed_at_ms
                || fix.point.lat != prior.point.lat
                || fix.point.lon != prior.point.lon
                || fix.route != prior.route
                || fix.address != prior.address
        }) {
            trail.clear();
        }
    }
    if trail.last().is_some_and(|fix| {
        !crate::fleet::is_fresh(fix.observed_at_ms, interval, now)
            || date_of(fix.observed_at_ms) != date_of(now)
    }) {
        trail.clear();
    }
    trail
}

pub fn city_estimate(
    region: &Region,
    stop: &Place,
    date: NaiveDate,
    stream: &str,
    data: &Value,
    retrieved: i64,
    now: i64,
) -> Option<CityEstimate> {
    CitySnapshot::new(
        data,
        CityReceipt {
            started: retrieved,
            received: retrieved,
            response_date: None,
            response_age: None,
        },
    )?
    .assess(region, stop, date, stream, &[], now)?
    .estimate
}

struct Matching<'a> {
    date: NaiveDate,
    visits: &'a Visits,
    spans: &'a BTreeMap<Key, Span>,
    run: &'a Key,
    interval: u32,
}

enum Anchor {
    Away,
    Invalid,
    At(usize),
}

struct Position<'a> {
    progress: Option<super::RouteProgress>,
    previous_stop: Option<&'a str>,
    dwell: Option<(&'a Place, i64)>,
}

impl Matching<'_> {
    fn assigned(&self, time: i64) -> bool {
        self.spans
            .get(self.run)
            .is_some_and(|&(start, end)| (start..=end + 8 * MINUTE).contains(&time))
            && !interferes(self.spans, self.run, time, time)
    }

    fn ordered<'a>(
        &self,
        route: &[&'a Place],
        stream: &str,
        plate: &str,
    ) -> Option<Vec<&'a Place>> {
        let ordered: Vec<_> = route
            .iter()
            .copied()
            .filter(|row| has_service(row, self.date, stream))
            .collect();
        if ordered.len() < 2 || self.visits.len() != ordered.len() {
            return None;
        }
        let mut last = None;
        let mut keys = std::collections::BTreeSet::new();
        let mut points = std::collections::BTreeSet::new();
        for row in &ordered {
            let key = visit_key(row);
            let sequence = row.sequence?;
            let (start, end) = window(self.date, &key[2], &key[3])?;
            let point = row.point()?;
            if last.is_some_and(|(seq, finish)| seq >= sequence || finish > start)
                || self.visits.get(&key)?.as_ref()?.plate != plate
                || !keys.insert(key)
                || !points.insert((point.lat.to_bits(), point.lon.to_bits()))
            {
                return None;
            }
            last = Some((sequence, end));
        }
        Some(ordered)
    }

    fn anchor(&self, stops: &[&Place], fix: &Vehicle) -> Anchor {
        let mut close = stops.iter().enumerate().filter(|(_, row)| {
            row.point()
                .is_some_and(|point| point.distance(fix.point) <= 45.0)
        });
        let Some((index, row)) = close.next() else {
            return Anchor::Away;
        };
        if close.next().is_some() {
            return Anchor::Invalid;
        }
        let key = visit_key(row);
        let hours = self
            .visits
            .get(&key)
            .and_then(Option::as_ref)
            .and_then(|entry| entry.estimate)
            .or_else(|| window(self.date, &key[2], &key[3]));
        if hours.is_some_and(|(start, end)| {
            (start - 8 * MINUTE..=end + 8 * MINUTE).contains(&fix.observed_at_ms)
        }) {
            Anchor::At(index)
        } else {
            Anchor::Invalid
        }
    }

    fn progress<'a>(
        &self,
        stops: &[&'a Place],
        trail: &[&Vehicle],
        selected: usize,
        street_pilot: bool,
        allow_bridge: bool,
    ) -> Option<Position<'a>> {
        let latest = *trail.last()?;
        if !self.assigned(latest.observed_at_ms) {
            return None;
        }
        let (at, index, departed) = match self.anchor(stops, latest) {
            Anchor::At(at) => (at, trail.len() - 1, false),
            Anchor::Away if street_pilot => {
                let (at, index) = self.departure(stops, trail, None)?;
                (at, index, true)
            }
            _ => return None,
        };
        let mut located = Position {
            progress: None,
            previous_stop: if departed {
                stops[at].addr.as_deref()
            } else {
                None
            },
            dwell: None,
        };
        let mut newer = trail[index];
        let mut first_near = newer;
        let mut stationary = true;
        for (i, prior) in trail[..index].iter().copied().enumerate().rev() {
            if !self.assigned(prior.observed_at_ms) {
                return Some(located);
            }
            if !consecutive_fixes(prior, newer, self.interval)
                || latest.observed_at_ms - prior.observed_at_ms > 6 * MINUTE
            {
                return None;
            }
            let (previous, bridged) = match self.anchor(stops, prior) {
                Anchor::At(previous) => (previous, false),
                Anchor::Away
                    if allow_bridge
                        && street_pilot
                        && !departed
                        && trail[i + 1..].iter().all(|fix| names_stop(fix, stops[at])) =>
                {
                    let Some((previous, start)) =
                        self.departure(stops, &trail[..=i], Some(first_near))
                    else {
                        return Some(located);
                    };
                    if self
                        .progress(stops, &trail[..=start], selected, street_pilot, false)
                        .is_none()
                    {
                        return Some(located);
                    }
                    (previous, true)
                }
                _ => return Some(located),
            };
            if previous > at {
                return None;
            }
            if previous < at {
                if !departed && previous + 1 == at {
                    located.progress =
                        progress_between(stops, stops[previous], stops[at], stops[selected]);
                    if !bridged
                        && stationary
                        && latest.observed_at_ms - first_near.observed_at_ms >= 45_000
                    {
                        located.dwell = Some((stops[at], first_near.observed_at_ms));
                    }
                }
                return Some(located);
            }
            stationary &= latest.point.distance(prior.point) <= 20.0;
            first_near = prior;
            newer = prior;
        }
        Some(located)
    }

    fn departure(
        &self,
        stops: &[&Place],
        trail: &[&Vehicle],
        next: Option<&Vehicle>,
    ) -> Option<(usize, usize)> {
        static STREET: LazyLock<regex::Regex> = LazyLock::new(|| {
            regex::Regex::new(r"^高雄市鼓山區\s+([\p{Han}]{1,12}(?:路|街|大道))$").unwrap()
        });
        let last = trail.last()?;
        let mut start = trail.len() - 1;
        while start > 0 && matches!(self.anchor(stops, trail[start]), Anchor::Away) {
            let before = trail[start - 1];
            if last.observed_at_ms - before.observed_at_ms > 3 * MINUTE
                || !self.assigned(before.observed_at_ms)
                || !consecutive_fixes(before, trail[start], self.interval)
            {
                return None;
            }
            start -= 1;
        }
        let Anchor::At(from) = self.anchor(stops, trail[start]) else {
            return None;
        };
        let (first, second) = (stops[from], *stops.get(from + 1)?);
        if start == trail.len() - 1
            || !names_stop(trail[start], first)
            || next.is_some_and(|fix| {
                !matches!(self.anchor(stops, fix), Anchor::At(index) if index == from + 1)
                    || !names_stop(fix, second)
                    || !consecutive_fixes(trail[start], fix, self.interval)
            })
        {
            return None;
        }
        let (origin, destination) = (first.point()?, second.point()?);
        let span = origin.distance(destination);
        if span > 1000.0 {
            return None;
        }
        let mut away = origin.distance(trail[start].point);
        let mut remaining = destination.distance(trail[start].point);
        for fix in trail[start + 1..].iter().copied().chain(next) {
            if !next.is_some_and(|endpoint| std::ptr::eq(endpoint, fix)) {
                let label = STREET.captures(fix.address.trim())?.get(1)?.as_str();
                let from_street = first.addr.as_deref()?.starts_with(label);
                let to_street = second.addr.as_deref()?.starts_with(label);
                if !(if next.is_some() {
                    from_street || to_street
                } else {
                    from_street && to_street
                }) {
                    return None;
                }
            }
            let (next_away, next_remaining) =
                (origin.distance(fix.point), destination.distance(fix.point));
            if next_away - away < 15.0
                || remaining - next_remaining < 15.0
                || next_away + next_remaining > span + 30.0
            {
                return None;
            }
            away = next_away;
            remaining = next_remaining;
        }
        Some((from, start))
    }
}

fn names_stop(fix: &Vehicle, stop: &Place) -> bool {
    let Some(address) = &stop.addr else {
        return false;
    };
    let label = fix.address.trim();
    label == address
        || stop
            .village
            .as_ref()
            .is_some_and(|village| label == format!("{village} {address}"))
}

#[derive(Clone, Deserialize)]
pub(super) struct ArrivalModel {
    version: u8,
    area: String,
    route: String,
    stream: String,
    signature: String,
    evaluated_through: NaiveDate,
    valid_through: NaiveDate,
    bands: BTreeMap<String, Band>,
}

#[derive(Clone, Deserialize)]
struct Band {
    low: f64,
    high: f64,
    pairs: Vec<(String, String)>,
}

fn prediction(
    models: &[ArrivalModel],
    route: &[&Place],
    stream: &str,
    date: NaiveDate,
    anchor: &Place,
    stop: &Place,
    observed: i64,
    now: i64,
) -> Option<CityEstimate> {
    if models.is_empty()
        || stop.sequence? <= anchor.sequence?
        || observed > now
        || now - observed > 4 * MINUTE
    {
        return None;
    }
    // Compare the decoded signature to normalize JSON number formatting across engines.
    let expected = route
        .iter()
        .map(|row| {
            json!([
                row.id,
                row.sequence,
                row.time,
                row.end_time,
                row.lat,
                row.lon,
                row.days.as_ref().and_then(|days| days.get(stream))
            ])
        })
        .collect::<Vec<_>>();
    let model = models.iter().find(|model| {
        model.version == 1
            && model.area == "kaohsiung"
            && Some(&model.route) == stop.route_id.as_ref()
            && model.stream == stream
            && model.evaluated_through < date
            && date <= model.valid_through
            && serde_json::from_str::<Vec<Value>>(&model.signature)
                .is_ok_and(|rows| signature_matches(&rows, &expected))
    })?;
    let point = observed + on(date, stop.time.as_deref()?)? - on(date, anchor.time.as_deref()?)?;
    let lead = (point - now) as f64 / MINUTE as f64;
    if !(5.0..=15.0).contains(&lead) {
        return None;
    }
    let band = model
        .bands
        .get(if lead < 10.0 { "5–10" } else { "10–15" })?;
    if band.high < band.low
        || !band
            .pairs
            .iter()
            .any(|(a, b)| a == &anchor.id && b == &stop.id)
    {
        return None;
    }
    let point = point as f64 / MINUTE as f64;
    let padding = f64::max(0.0, (now - observed - MINUTE) as f64 / (2 * MINUTE) as f64)
        + if lead >= 10.0 { 0.5 } else { 0.0 };
    let low = (point + band.low - padding).floor() * MINUTE as f64;
    let high = (point + band.high + padding).ceil() * MINUTE as f64;
    if low <= now as f64 || !(0.0..=6.0 * MINUTE as f64).contains(&(high - low)) {
        return None;
    }
    let (low, high) = (low as i64, high as i64);
    Some(CityEstimate {
        start: clock(low)?,
        end: clock(high)?,
        expires_ms: low.min(observed + 4 * MINUTE + 1),
    })
}

fn signature_matches(model: &[Value], actual: &[Value]) -> bool {
    model.len() == actual.len()
        && model.iter().zip(actual).all(|(a, b)| {
            let (Some(a), Some(b)) = (a.as_array(), b.as_array()) else {
                return false;
            };
            a.len() == 7
                && b.len() == 7
                && a.iter().zip(b).enumerate().all(|(index, (a, b))| {
                    if matches!(index, 4 | 5) && a.is_number() && b.is_number() {
                        a.as_f64() == b.as_f64()
                    } else {
                        a == b
                    }
                })
        })
}
