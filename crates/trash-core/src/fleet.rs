//! Publisher GPS formats and time provenance. Timetable rows never become observations.
use crate::boundaries::Point;
use chrono::{DateTime, FixedOffset, NaiveDateTime, TimeZone};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::LazyLock,
};

#[derive(Clone, Deserialize)]
pub struct Feed {
    pub adapter: String,
    pub url: String,
    pub min_interval_seconds: u32,
    pub fallback_url: String,
}

#[derive(Clone, Serialize)]
pub struct Vehicle {
    pub id: String,
    pub route: String,
    pub address: String,
    pub point: Point,
    pub observed_at_ms: i64,
}

#[derive(Serialize)]
pub struct Report {
    pub received_at_ms: i64,
    pub publisher_retrieved_ms: Option<i64>,
    pub observed: Vec<Vehicle>,
    pub stale: Vec<Vehicle>,
    pub ambiguous: usize,
}

static BASIC: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)").unwrap());
static WALL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)(?::(\d\d)(\.\d{1,9})?)?(Z|[+-]\d\d:?\d\d)?$")
        .unwrap()
});
static NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[+-]?\d+(?:\.\d+)?$").unwrap());

fn parse_time(value: &str) -> Option<i64> {
    let input = value.trim().replace('/', "-");
    let expanded = BASIC.replace(&input, "${1}-${2}-${3}T${4}:${5}:${6}");
    let groups = WALL.captures(&expanded)?;
    let wall = format!(
        "{}T{}:{}{}",
        &groups[1],
        &groups[2],
        groups.get(3).map_or("00", |v| v.as_str()),
        groups.get(4).map_or("", |v| v.as_str())
    );
    let time = NaiveDateTime::parse_from_str(&wall, "%Y-%m-%dT%H:%M:%S%.f").ok()?;
    let zone = groups.get(5).map_or("+08:00", |value| value.as_str());
    let seconds = if zone.eq_ignore_ascii_case("z") {
        0
    } else {
        let sign = if zone.starts_with('-') { -1 } else { 1 };
        let hours: i32 = zone[1..3].parse().ok()?;
        let minutes: i32 = zone[zone.len() - 2..].parse().ok()?;
        if hours > 23 || minutes > 59 {
            return None;
        }
        sign * (3600 * hours + 60 * minutes)
    };
    Some(
        FixedOffset::east_opt(seconds)?
            .from_local_datetime(&time)
            .single()?
            .timestamp_millis(),
    )
}

fn string(value: &Value) -> String {
    match value {
        Value::String(value) => value.clone(),
        Value::Number(value) => value.to_string(),
        _ => String::new(),
    }
}

fn coordinate(value: &Value) -> Option<f64> {
    match value {
        Value::Number(v) => v.as_f64(),
        Value::String(v) if NUMBER.is_match(v.trim()) => v.trim().parse().ok(),
        _ => None,
    }
}

pub fn observations(
    data: &Value,
    adapter: &str,
    interval_seconds: u32,
    received_at_ms: i64,
) -> Result<Report, &'static str> {
    let relay = match adapter {
        "new_taipei_positions" => Some("new-taipei-truck-positions"),
        "chiayi_city_positions" if !data.is_array() => Some("chiayi-city-truck-positions"),
        _ => None,
    };
    let rows = match adapter {
        _ if relay.is_some() && relay == data["source"].as_str() => data["vehicles"].as_array(),
        "chiayi_city_positions" | "taichung_positions" => data.as_array(),
        "kaohsiung_positions" | "tainan_positions"
            if data["success"] == true
                && (data.get("errorCode").is_none() || data["errorCode"] == 0) =>
        {
            data["data"].as_array()
        }
        _ => None,
    }
    .ok_or("unrecognized response")?;
    let mut vehicles = BTreeMap::<String, Vehicle>::new();
    let mut ambiguous = BTreeSet::<String>::new();
    for row in rows {
        let (id, route, addr, lat, lon, time) = match adapter {
            _ if relay.is_some() => ("id", "route", "address", "lat", "lon", "when"),
            "chiayi_city_positions" => (
                "CarNo",
                "CarName",
                "Caption",
                "car_x",
                "car_y",
                "LastUpdate",
            ),
            "taichung_positions" => ("car", "lineid", "location", "Y", "X", "time"),
            _ => ("car", "linid", "location", "y", "x", "time"),
        };
        let Some(id) = row[id].as_str().map(str::trim).filter(|id| !id.is_empty()) else {
            continue;
        };
        let route = string(&row[route]);
        if adapter == "chiayi_city_positions" && (id.len() > 30 || route.len() > 60) {
            continue;
        }
        let (Some(lat), Some(lon)) = (coordinate(&row[lat]), coordinate(&row[lon])) else {
            continue;
        };
        if !(21.0..=27.0).contains(&lat) || !(117.0..=123.0).contains(&lon) {
            continue;
        }
        let observed = if relay.is_some() {
            row[time].as_i64()
        } else {
            row[time].as_str().and_then(parse_time)
        };
        let Some(when) = observed else {
            continue;
        };
        let address = string(&row[addr]);
        let previous = vehicles.get(id);
        if previous.is_none_or(|vehicle| when > vehicle.observed_at_ms) {
            ambiguous.remove(id);
            vehicles.insert(
                id.into(),
                Vehicle {
                    id: id.into(),
                    route,
                    address,
                    point: Point { lat, lon },
                    observed_at_ms: when,
                },
            );
        } else if previous.is_some_and(|vehicle| {
            when == vehicle.observed_at_ms
                && (lat != vehicle.point.lat
                    || lon != vehicle.point.lon
                    || route != vehicle.route
                    || (matches!(
                        adapter,
                        "taichung_positions" | "chiayi_city_positions" | "kaohsiung_positions"
                    ) && address != vehicle.address))
        }) {
            ambiguous.insert(id.into());
        }
    }
    if !rows.is_empty() && vehicles.is_empty() {
        return Err("no valid observations");
    }
    let mut valid: Vec<_> = vehicles
        .into_values()
        .filter(|vehicle| !ambiguous.contains(&vehicle.id))
        .collect();
    valid.sort_by(|a, b| {
        b.observed_at_ms
            .cmp(&a.observed_at_ms)
            .then(a.id.cmp(&b.id))
    });
    let (observed, stale) = valid
        .into_iter()
        .partition(|vehicle| is_fresh(vehicle.observed_at_ms, interval_seconds, received_at_ms));
    Ok(Report {
        received_at_ms,
        publisher_retrieved_ms: data["retrieved_at"]
            .as_str()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .map(|value| value.timestamp_millis()),
        observed,
        stale,
        ambiguous: ambiguous.len(),
    })
}

pub fn is_fresh(observed_at_ms: i64, interval_seconds: u32, now: i64) -> bool {
    observed_at_ms >= now.saturating_sub(2000 * i64::from(interval_seconds))
        && observed_at_ms <= now.saturating_add(60000)
}

/// Per-URL cadence for a foreground poller. Monotonic milliseconds keep retries
/// stable across wall clock adjustments. The publisher's HTTP date is converted
/// to a duration using the wall clock when the response arrives.
#[derive(Default)]
pub struct PollCadence {
    feeds: BTreeMap<String, PollDeadline>,
}

#[derive(Default)]
struct PollDeadline {
    due: u64,
    failures: u32,
}

impl PollCadence {
    pub fn reserve(&mut self, url: String, interval_seconds: u32, now: u64) -> u64 {
        let slot = self.feeds.entry(url).or_default();
        if slot.due > now {
            return slot.due - now;
        }
        slot.due = now.saturating_add(poll_interval(interval_seconds));
        0
    }

    pub fn finish(
        &mut self,
        url: &str,
        interval_seconds: u32,
        monotonic: u64,
        wall: i64,
        accepted: bool,
        retry_after: Option<&str>,
    ) {
        let Some(slot) = self.feeds.get_mut(url) else {
            return;
        };
        if accepted {
            slot.failures = 0;
            return;
        }
        slot.failures = (slot.failures + 1).min(3);
        let backoff = poll_interval(interval_seconds) * (1 << slot.failures);
        let retry = retry_after
            .and_then(|value| retry_duration(value, wall))
            .unwrap_or_default();
        slot.due = slot.due.max(monotonic.saturating_add(backoff.max(retry)));
    }
}

fn poll_interval(seconds: u32) -> u64 {
    u64::from(seconds.max(60)) * 1000
}

fn retry_duration(value: &str, wall: i64) -> Option<u64> {
    let value = value.trim();
    if let Ok(seconds) = value.parse::<u64>() {
        return Some(seconds.min(86400) * 1000);
    }
    let until = DateTime::parse_from_rfc2822(value).ok()?.timestamp_millis();
    Some(until.saturating_sub(wall).clamp(0, 86400000) as u64)
}
