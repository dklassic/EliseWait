//! Resolve only a complete printed street pair. The response must agree in both directions
//! and lie inside the published municipality and township boundary.
use crate::{BoundaryIndex, Coordinates, EditionError};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use regex::Regex;
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    sync::{Arc, LazyLock, Mutex},
};
use trash_core::visits::place_search_text;

static ROAD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[\p{Han}0-9]{1,16}?(?:大道|路|街)(?:[一二三四五六七八九十0-9]+段)?(?:[0-9]+巷)?(?:[0-9]+弄)?$").unwrap()
});
static INSTRUCTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"號|對面|右轉|左轉|轉進|回轉|沿線|沿路|經過|旁邊|[路街巷弄段口0-9][至到往]")
        .unwrap()
});
static LANE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.*?)[0-9]+[巷弄]$").unwrap());

fn road_name(value: &str) -> String {
    let mut folded = place_search_text(value.trim());
    for (i, char) in ["十", "九", "八", "七", "六", "五", "四", "三", "二", "一"]
        .iter()
        .enumerate()
    {
        folded = folded.replace(&format!("{}段", 10 - i), &format!("{char}段"));
    }
    folded
}

pub(crate) fn junction_streets(address: &str, area: &str, district: &str) -> Option<Vec<String>> {
    if district.is_empty() && !["hsinchu-city", "chiayi-city"].contains(&area) {
        return None;
    }
    let addr: String = road_name(address)
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    if INSTRUCTION.is_match(&addr) {
        return None;
    }
    let pair = ["交叉路口", "交叉口", "交會處", "十字路口", "口"]
        .iter()
        .find_map(|s| addr.strip_suffix(s))?;
    let parts = pair.split(['與', '及', '、', '/', '&']).collect::<Vec<_>>();
    let valid = |a: &str, b: &str| {
        (a != b && ROAD.is_match(a) && ROAD.is_match(b)).then(|| vec![a.to_owned(), b.to_owned()])
    };
    if let [a, b] = parts.as_slice() {
        let alternative = b
            .strip_suffix('路')
            .filter(|s| s.ends_with(['街', '路', '巷', '弄', '段']));
        return valid(a, alternative.unwrap_or(b));
    }
    if parts.len() != 1 {
        return None;
    }
    let mut candidates = pair
        .char_indices()
        .skip(1)
        .filter_map(|(i, _)| valid(&pair[..i], &pair[i..]));
    if let Some(found) = candidates.next() {
        return candidates.next().is_none().then_some(found);
    }
    let lane = LANE.captures(pair)?;
    valid(lane.get(1)?.as_str(), pair)
}

#[derive(uniffi::Object)]
pub struct JunctionLookup {
    area: String,
    city: String,
    district: String,
    streets: Vec<String>,
    state: Mutex<State>,
}

#[derive(Clone)]
enum Request {
    Counties,
    Towns(String),
    Cross {
        county: String,
        town: String,
        name: String,
        side: usize,
    },
}

struct State {
    requests: VecDeque<Request>,
    directions: BTreeMap<String, [BTreeSet<(u64, u64)>; 2]>,
    found: Option<Coordinates>,
}

type Fields = BTreeMap<String, String>;
fn records(bytes: &[u8], root: &str, tag: &str) -> Result<Vec<Fields>, EditionError> {
    if bytes.len() > 2 * 1024 * 1024 {
        return Err(EditionError::IncompatibleData);
    }
    let doc = roxmltree::Document::parse(
        std::str::from_utf8(bytes).map_err(|_| EditionError::IncompatibleData)?,
    )
    .map_err(|_| EditionError::IncompatibleData)?;
    let top = doc.root_element();
    if top.tag_name().name() != root {
        return Err(EditionError::IncompatibleData);
    }
    top.children()
        .filter(|node| node.is_element())
        .map(|record| {
            if record.tag_name().name() != tag {
                return Err(EditionError::IncompatibleData);
            }
            Ok(record
                .children()
                .filter(|n| n.is_element())
                .map(|v| {
                    (
                        v.tag_name().name().into(),
                        v.text().unwrap_or("").trim().into(),
                    )
                })
                .collect())
        })
        .collect()
}

#[uniffi::export]
impl JunctionLookup {
    #[uniffi::constructor]
    pub fn start(
        area: String,
        city: String,
        district: String,
        streets: Vec<String>,
    ) -> Result<Arc<Self>, EditionError> {
        if streets.len() != 2
            || !streets.iter().all(|s| ROAD.is_match(s))
            || streets[0] == streets[1]
        {
            return Err(EditionError::InvalidContext);
        }
        Ok(Arc::new(Self {
            area,
            city: place_search_text(&city),
            district: place_search_text(&district),
            streets,
            state: Mutex::new(State {
                requests: VecDeque::from([Request::Counties]),
                directions: BTreeMap::new(),
                found: None,
            }),
        }))
    }
    pub fn next_url(&self) -> Option<String> {
        let state = self.state.lock().ok()?;
        let path = match state.requests.front()? {
            Request::Counties => "other/ListCounty".into(),
            Request::Towns(code) => format!("other/ListTown1/{code}"),
            Request::Cross {
                county, town, side, ..
            } => format!(
                "idc/ListRoadCross/{county}/{town}/{}",
                utf8_percent_encode(&self.streets[*side], NON_ALPHANUMERIC)
            ),
        };
        Some(format!("https://api.nlsc.gov.tw/{path}"))
    }
    pub fn accept(
        &self,
        bytes: Vec<u8>,
        boundaries: Arc<BoundaryIndex>,
    ) -> Result<(), EditionError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| EditionError::IncompatibleData)?;
        let request = state
            .requests
            .pop_front()
            .ok_or(EditionError::InvalidContext)?;
        let mut ok = true;
        match request {
            Request::Counties => {
                let rows: Vec<_> = records(&bytes, "countyItems", "countyItem")?
                    .into_iter()
                    .filter(|r| {
                        r.get("countyname")
                            .is_some_and(|n| place_search_text(n) == self.city)
                    })
                    .collect();
                if let [r] = rows.as_slice() {
                    if let Some(code) = r
                        .get("countycode")
                        .filter(|s| s.len() == 1 && s.as_bytes()[0].is_ascii_uppercase())
                    {
                        state.requests.push_back(Request::Towns(code.clone()));
                    }
                }
            }
            Request::Towns(county) => {
                let rows: Vec<_> = records(&bytes, "townItems", "townItem")?
                    .into_iter()
                    .filter(|r| {
                        self.district.is_empty()
                            || r.get("townname")
                                .is_some_and(|n| place_search_text(n) == self.district)
                    })
                    .collect();
                if rows.is_empty() || rows.len() > if self.district.is_empty() { 3 } else { 1 } {
                    return Ok(());
                }
                for r in rows {
                    let Some(code) = r.get("towncode01").filter(|s| {
                        s.len() == 3
                            && s.as_bytes()[0].is_ascii_uppercase()
                            && s.as_bytes()[1..].iter().all(u8::is_ascii_digit)
                    }) else {
                        ok = false;
                        break;
                    };
                    let Some(name) = r.get("townname") else {
                        ok = false;
                        break;
                    };
                    for side in [0, 1] {
                        state.requests.push_back(Request::Cross {
                            county: county.clone(),
                            town: code.clone(),
                            name: place_search_text(name),
                            side,
                        });
                    }
                }
            }
            Request::Cross {
                town, name, side, ..
            } => {
                let mut points = BTreeSet::new();
                for row in records(&bytes, "crossRoads", "crossRoad")?
                    .into_iter()
                    .filter(|r| {
                        r.get("name")
                            .is_some_and(|n| road_name(n) == self.streets[1 - side])
                    })
                {
                    let lon = row.get("x").and_then(|v| v.parse::<f64>().ok());
                    let lat = row.get("y").and_then(|v| v.parse::<f64>().ok());
                    let Some((lon, lat)) = lon
                        .zip(lat)
                        .filter(|(x, y)| (116.0..=124.0).contains(x) && (20.0..=27.0).contains(y))
                    else {
                        ok = false;
                        break;
                    };
                    if !boundaries
                        .locality(Coordinates { lat, lon }, 0.0, true)
                        .is_some_and(|l| {
                            l.area == self.area && place_search_text(&l.district) == name
                        })
                    {
                        ok = false;
                        break;
                    }
                    points.insert((lat.to_bits(), lon.to_bits()));
                }
                state.directions.entry(town).or_default()[side] = points;
                if state.requests.is_empty()
                    && ok
                    && state.directions.values().all(|pair| pair[0] == pair[1])
                {
                    let points: BTreeSet<_> = state
                        .directions
                        .values()
                        .flat_map(|pair| pair[0].iter().copied())
                        .collect();
                    if points.len() == 1 {
                        if let Some(&(lat, lon)) = points.first() {
                            state.found = Some(Coordinates {
                                lat: f64::from_bits(lat),
                                lon: f64::from_bits(lon),
                            });
                        }
                    }
                }
            }
        }
        if !ok {
            state.requests.clear();
            state.found = None
        }
        Ok(())
    }
    pub fn point(&self) -> Option<Coordinates> {
        self.state.lock().ok()?.found.clone()
    }
}
