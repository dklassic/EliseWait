//! Point-in-polygon against the released TWD97 administrative boundaries.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct Boundaries {
    scale: f64,
    margin_m: f64,
    counties: Regions,
    districts: BTreeMap<String, Regions>,
}

type Regions = BTreeMap<String, Vec<serde_json::Value>>;

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Locality {
    pub area: String,
    pub district: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Point {
    pub lat: f64,
    pub lon: f64,
}

impl Point {
    pub fn valid(self) -> bool {
        self.lat.abs() <= 90.0 && self.lon.abs() <= 180.0
    }

    pub fn distance(self, other: Self) -> f64 {
        let h = ((other.lat - self.lat).to_radians() / 2.0).sin().powi(2)
            + self.lat.to_radians().cos()
                * other.lat.to_radians().cos()
                * ((other.lon - self.lon).to_radians() / 2.0).sin().powi(2);
        12742000.0 * h.sqrt().min(1.0).asin()
    }
}

struct Probe {
    x: f64,
    y: f64,
    lon_metres: f64,
    lat_metres: f64,
    radius: f64,
}

#[derive(PartialEq, Eq)]
enum Hit {
    Outside,
    Near,
    Inside,
}

fn ring_values(encoded: &str) -> Option<Vec<i32>> {
    let mut points = Vec::<i32>::new();
    let (mut current, mut bits) = (0u32, 0u32);
    for byte in encoded.bytes() {
        if !(63..=126).contains(&byte) || bits > 30 {
            return None;
        }
        let group = u32::from(byte - 63);
        current |= (group & 31) << bits;
        if group >= 32 {
            bits += 5;
            continue;
        }
        let delta = ((current >> 1) as i32) ^ -((current & 1) as i32);
        let prior = points
            .len()
            .checked_sub(2)
            .map(|i| points[i])
            .unwrap_or_default();
        points.push(prior.checked_add(delta)?);
        current = 0;
        bits = 0;
    }
    (bits == 0 && points.len() >= 6 && points.len() % 2 == 0).then_some(points)
}

fn within(polygon: &serde_json::Value, p: &Probe) -> Hit {
    let Some(values) = polygon.as_array() else {
        return Hit::Near;
    };
    let bounds = values
        .iter()
        .take(4)
        .map(serde_json::Value::as_f64)
        .collect::<Option<Vec<_>>>();
    let Some(bounds) = bounds else {
        return Hit::Near;
    };
    let [west, south, east, north] = bounds.as_slice() else {
        return Hit::Near;
    };
    if (west - p.x) * p.lon_metres > p.radius
        || (p.x - east) * p.lon_metres > p.radius
        || (south - p.y) * p.lat_metres > p.radius
        || (p.y - north) * p.lat_metres > p.radius
    {
        return Hit::Outside;
    }
    let mut inside = false;
    for ring in values.iter().skip(4) {
        let Some(points) = ring.as_str().and_then(ring_values) else {
            return Hit::Near;
        };
        let project = |pair: &[i32]| {
            (
                (f64::from(pair[0]) - p.x) * p.lon_metres,
                (f64::from(pair[1]) - p.y) * p.lat_metres,
            )
        };
        let (mut ax, mut ay) = project(&points[points.len() - 2..]);
        for pair in points.chunks_exact(2) {
            let (bx, by) = project(pair);
            let (dx, dy) = (bx - ax, by - ay);
            let length = dx * dx + dy * dy;
            let along = if length > 0.0 {
                (-(ax * dx + ay * dy) / length).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let (nx, ny) = (ax + along * dx, ay + along * dy);
            if nx * nx + ny * ny <= p.radius * p.radius {
                return Hit::Near;
            }
            if (ay > 0.0) != (by > 0.0) && ax - ay * dx / dy > 0.0 {
                inside = !inside;
            }
            (ax, ay) = (bx, by);
        }
    }
    if inside {
        Hit::Inside
    } else {
        Hit::Outside
    }
}

fn certain_region<'a>(regions: &'a Regions, point: &Probe) -> Option<&'a str> {
    let mut found = None;
    for (name, polygons) in regions {
        let mut status = Hit::Outside;
        for polygon in polygons {
            let candidate = within(polygon, point);
            if candidate == Hit::Inside {
                status = candidate;
                break;
            }
            if candidate == Hit::Near {
                status = candidate;
            }
        }
        match status {
            Hit::Inside if found.is_none() => found = Some(name.as_str()),
            Hit::Outside => (),
            _ => return None,
        }
    }
    found
}

impl Boundaries {
    /// Center of the published bounding boxes for address-search ranking.
    pub fn center(&self, area: &str, district: &str) -> Option<Point> {
        let polygons = self
            .districts
            .get(area)
            .and_then(|regions| regions.get(district))
            .or_else(|| self.counties.get(area))?;
        let mut bounds = [
            f64::INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::NEG_INFINITY,
        ];
        for polygon in polygons {
            let row = polygon.as_array()?;
            for (index, bound) in bounds.iter_mut().enumerate() {
                let coordinate = row.get(index)?.as_f64()?;
                *bound = if index < 2 {
                    bound.min(coordinate)
                } else {
                    bound.max(coordinate)
                };
            }
        }
        let point = Point {
            lon: (bounds[0] + bounds[2]) / (2.0 * self.scale),
            lat: (bounds[1] + bounds[3]) / (2.0 * self.scale),
        };
        point.valid().then_some(point)
    }

    pub fn resolve(&self, point: Point, accuracy: f64, manual: bool) -> Option<Locality> {
        if !point.valid()
            || !accuracy.is_finite()
            || accuracy < 0.0
            || !self.scale.is_finite()
            || self.scale <= 0.0
            || self.margin_m < 0.0
        {
            return None;
        }
        let lat_metres = 110000.0 / self.scale;
        let probe = Probe {
            x: point.lon * self.scale,
            y: point.lat * self.scale,
            lon_metres: lat_metres * point.lat.to_radians().cos(),
            lat_metres,
            radius: accuracy + if manual { 0.0 } else { self.margin_m },
        };
        let area = certain_region(&self.counties, &probe)?;
        let district = self
            .districts
            .get(area)
            .and_then(|regions| certain_region(regions, &probe))
            .unwrap_or_default();
        Some(Locality {
            area: area.into(),
            district: district.into(),
        })
    }
}
