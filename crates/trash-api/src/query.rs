use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Nearby {
    pub area: Option<String>,
    pub district: Option<String>,
    pub kind: Option<String>,
    pub stream: Option<String>,
    pub day: Option<u8>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub radius_m: Option<f64>,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

impl Nearby {
    pub fn validate(&mut self, stops: bool) -> Result<(), &'static str> {
        if self.lat.is_some() != self.lon.is_some() || self.radius_m.is_some() && self.lat.is_none()
        {
            return Err("Provide both lat and lon for a geographic query.");
        }
        if self.lat.is_some_and(|x| !(-90.0..=90.0).contains(&x))
            || self.lon.is_some_and(|x| !(-180.0..=180.0).contains(&x))
            || self.radius_m.is_some_and(|r| !r.is_finite() || r < 0.0)
        {
            return Err("Invalid coordinate or radius_m.");
        }
        if self.limit.is_some_and(|l| !(1..=250).contains(&l)) {
            return Err("limit must be between 1 and 250.");
        }
        if self.stream.as_deref() == Some("general") {
            self.stream = Some("garbage".into());
        }
        if self
            .stream
            .as_deref()
            .is_some_and(|s| !matches!(s, "garbage" | "recycling" | "food"))
            || self.day.is_some_and(|d| !(1..=7).contains(&d))
        {
            return Err("Use garbage, recycling or food and ISO weekdays 1–7.");
        }
        if stops && self.kind.is_some() {
            return Err("kind applies to facilities.");
        }
        if !stops && (self.day.is_some() || self.stream.is_some()) {
            return Err(
                "stream and day apply to stops. Facility acceptance and opening hours are in note.",
            );
        }
        if self.kind.as_deref().is_some_and(|k| {
            !matches!(
                k,
                "city_bin" | "venue_bin" | "clothing_bin" | "timed_facility"
            )
        }) {
            return Err("Unknown facility kind.");
        }
        Ok(())
    }

    fn matches(&self, row: &Value) -> bool {
        for (field, filter) in [
            ("area", &self.area),
            ("district", &self.district),
            ("kind", &self.kind),
        ] {
            if let Some(value) = filter {
                if row[field].as_str() != Some(value) {
                    return false;
                }
            }
        }
        if self.stream.is_none() && self.day.is_none() {
            return true;
        }
        if self.stream.is_none()
            && row["service_days"].as_array().is_some_and(|days| {
                days.iter()
                    .any(|day| self.day.is_some_and(|value| day == value))
            })
        {
            return true;
        }
        row["days"].as_object().is_some_and(|days| {
            days.iter().any(|(stream, weekdays)| {
                self.stream.as_ref().is_none_or(|filter| filter == stream)
                    && weekdays
                        .as_array()
                        .is_some_and(|ds| ds.iter().any(|d| self.day.is_none_or(|v| d == v)))
            })
        })
    }

    pub fn rows(&self, records: &[Value]) -> Vec<Value> {
        let origin = self.lat.zip(self.lon);
        let mut matches = Vec::new();
        for row in records.iter().filter(|r| self.matches(r)) {
            let mut distance = 0.0;
            if let Some((lat, lon)) = origin {
                let Some((y, x)) = row["lat"].as_f64().zip(row["lon"].as_f64()) else {
                    continue;
                };
                distance = distance_m(lat, lon, y, x);
                if self.radius_m.is_some_and(|r| distance > r) {
                    continue;
                }
            }
            matches.push((distance, row));
        }
        matches.sort_unstable_by(|(ad, a), (bd, b)| {
            ad.total_cmp(bd).then_with(|| key(a).cmp(&key(b)))
        });
        matches
            .into_iter()
            .skip(self.offset.unwrap_or(0) as usize)
            .take(self.limit.unwrap_or(50) as usize)
            .map(|(distance, row)| {
                let mut result = row.clone();
                if origin.is_some() {
                    result["distance_m"] = json!(distance.round() as i64);
                }
                result
            })
            .collect()
    }
}

fn key(row: &Value) -> (&str, &str) {
    (
        row["source_id"].as_str().unwrap_or_default(),
        row["id"].as_str().unwrap_or_default(),
    )
}

fn distance_m(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let a = ((lat2 - lat1).to_radians() / 2.0).sin().powi(2)
        + lat1.to_radians().cos()
            * lat2.to_radians().cos()
            * ((lon2 - lon1).to_radians() / 2.0).sin().powi(2);
    // Mean WGS84 radius, matching PostGIS geography's spherical distance.
    2.0 * 6_371_008.771_415 * a.clamp(0.0, 1.0).sqrt().asin()
}

pub fn route(stops: &[Value], area: &str, id: &str) -> Vec<Value> {
    let mut rows: Vec<_> = stops
        .iter()
        .filter(|r| r["area"] == area && r["route_id"] == id)
        .collect();
    rows.sort_unstable_by_key(|r| (r["sequence"].as_u64().unwrap_or(u64::MAX), key(r)));
    rows.into_iter().cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_use_the_selected_streams_weekdays() {
        let stops =
            vec![json!({"id":"a","source_id":"sample","days":{"garbage":[1,2],"recycling":[2]}})];
        let query = Nearby {
            day: Some(1),
            stream: Some("recycling".into()),
            ..Default::default()
        };
        assert!(query.rows(&stops).is_empty());
        assert_eq!(
            Nearby {
                day: Some(2),
                ..query
            }
            .rows(&stops)
            .len(),
            1
        );
    }

    #[test]
    fn distance_queries_skip_unlocated_features_and_paginate_after_sorting() {
        let places = vec![
            json!({"source_id":"sample","id":"x","lat":null,"lon":null}),
            json!({"source_id":"sample","id":"b","lat":25.02,"lon":121.0}),
            json!({"source_id":"sample","id":"a","lat":25.0,"lon":121.0}),
        ];
        let query = Nearby {
            lat: Some(25.0),
            lon: Some(121.0),
            radius_m: Some(2500.0),
            offset: Some(1),
            ..Default::default()
        };
        let rows = query.rows(&places);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], "b");
        assert_eq!(rows[0]["distance_m"], 2224);
        assert_eq!(Nearby::default().rows(&places).len(), 3);
    }
}
