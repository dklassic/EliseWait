//! The national directory uses compact positional rows shared with the web release.
use crate::{BilingualText, EditionError, Release};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, sync::Arc};
use trash_core::{calendar::weekday, rules::LocalDate, visits::place_search_text};

#[derive(uniffi::Object)]
pub struct MinistryDirectory {
    rows: Vec<Value>,
}

#[derive(uniffi::Record)]
pub struct MinistryRoute {
    pub id: String,
    pub code: String,
    pub district: String,
    pub name: String,
    pub method: BilingualText,
    pub count: u32,
    pub repeated_numbers: Vec<u32>,
    pub note: Option<BilingualText>,
    pub timetable_url: String,
    pub diagram_url: String,
}

#[derive(uniffi::Record)]
pub struct MinistryCard {
    pub id: String,
    pub number: u32,
    pub address: String,
}

#[derive(uniffi::Record)]
pub struct MinistryMaterial {
    pub material: String,
    pub days: Vec<u8>,
    pub printed_time: String,
}

#[derive(uniffi::Record)]
pub struct MinistryVisit {
    pub previous: Option<MinistryCard>,
    pub next: Option<MinistryCard>,
    pub route: MinistryRoute,
    pub card: MinistryCard,
    pub materials: Vec<MinistryMaterial>,
    pub time: Option<String>,
    pub explanation: BilingualText,
    pub checked: String,
    pub card_url: Option<String>,
    pub local_ids: Vec<String>,
    pub junction_streets: Vec<String>,
}

fn bilingual(zh: &str, en: &str) -> BilingualText {
    BilingualText {
        zh: zh.into(),
        en: en.into(),
    }
}

fn string(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}

fn entries(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn method(v: &str) -> BilingualText {
    bilingual(
        v,
        match v {
            "沿線清運(不落地)" => "Curbside collection",
            "定點清運" => "Fixed-stop collection",
            "沿線清運(未實施垃圾不落地)" => "Along-route collection",
            "單一定點清運" => "Single collection site",
            other => other,
        },
    )
}

fn route(record: &Value) -> MinistryRoute {
    let id = string(&record[4]);
    let source = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx";
    let note = match string(&record[8]) {
        "empty_publisher_record" => Some(bilingual(
            "官方路線圖空白。",
            "The published route diagram is empty.",
        )),
        "conflicting_route_name" => Some(bilingual(
            "路線名稱不一致，請核對官方班表。",
            "The directory and diagram give different run names. Check the official timetable.",
        )),
        "no_published_stops" => Some(bilingual(
            "路線圖未列站點。",
            "The route diagram lists no stops.",
        )),
        "no_resident_stops" => Some(bilingual(
            "路線圖未列家戶站點。",
            "The diagram lists no household pickup stops.",
        )),
        "restricted_service" => Some(bilingual(
            "此班次服務特定對象。",
            "This route serves a restricted group.",
        )),
        "ambiguous_stop_identity" => Some(bilingual(
            "站點資料有歧義。",
            "Stop references are ambiguous in the diagram.",
        )),
        _ => None,
    };
    MinistryRoute {
        id: id.into(),
        district: string(&record[0]).into(),
        code: string(&record[2]).into(),
        name: string(&record[3]).into(),
        method: method(string(&record[1])),
        count: entries(&record[6]).len() as u32,
        repeated_numbers: entries(&record[10])
            .iter()
            .filter_map(Value::as_u64)
            .map(|n| n as u32)
            .collect(),
        note,
        timetable_url: format!("{source}?ddsPageID=LINEINFO&dbid={id}"),
        diagram_url: format!("{source}?ddsPageID=LINEPIC&dbid={id}"),
    }
}

fn card(diagram: &str, row: &Value) -> MinistryCard {
    MinistryCard {
        id: format!("ministry-{diagram}-{}", string(&row[3])),
        number: row[0].as_u64().unwrap_or(0) as u32,
        address: string(&row[1]).into(),
    }
}

// Match old timetable-only share links when the publisher later adds a diagram.
fn identifies(row: &Value, key: &str) -> bool {
    if row[3].as_str() == Some(key) {
        return true;
    }
    if !key.starts_with("row-") {
        return false;
    }
    let digest = format!("{:x}", Sha256::digest(string(&row[1]).as_bytes()));
    key == format!("row-{}-{}", row[0], &digest[..12])
}

fn search_terms(record: &Value, query: &str, city: &str) -> Vec<String> {
    let district = place_search_text(string(&record[0]));
    let title = place_search_text(&format!(
        "{} {} {} {} {}",
        district,
        string(&record[1]),
        method(string(&record[1])).en,
        string(&record[2]),
        string(&record[3])
    ));
    let city = place_search_text(city);
    place_search_text(query)
        .split_whitespace()
        .filter_map(|term| {
            let part = term.strip_prefix(&city).unwrap_or(term);
            let part = part.strip_prefix(&district).unwrap_or(part);
            (!part.is_empty() && !title.contains(part)).then(|| part.to_owned())
        })
        .collect()
}

fn matches(address: &str, terms: &[String]) -> bool {
    terms.is_empty() || {
        let folded = place_search_text(address);
        terms.iter().all(|t| folded.contains(t))
    }
}

#[uniffi::export]
impl Release {
    pub fn ministry_directory(&self, area: String) -> Result<Arc<MinistryDirectory>, EditionError> {
        MinistryDirectory::open(self.read(&format!("ministry-{area}"))?)
    }
}

#[uniffi::export]
impl MinistryDirectory {
    #[uniffi::constructor]
    pub fn open(data: Vec<u8>) -> Result<Arc<Self>, EditionError> {
        if data.len() > 25 * 1024 * 1024 {
            return Err(EditionError::IncompatibleData);
        }
        let rows: Vec<Value> =
            serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
        if rows.iter().any(|r| {
            r[4].as_str().is_none_or(|id| {
                id.is_empty() || id.len() > 16 || !id.bytes().all(|b| b.is_ascii_digit())
            })
        }) {
            return Err(EditionError::IncompatibleData);
        }
        Ok(Arc::new(Self { rows }))
    }

    pub fn districts(&self) -> Vec<String> {
        self.rows
            .iter()
            .map(|r| string(&r[0]).to_owned())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    pub fn routes(
        &self,
        district: String,
        city_name: String,
        query: String,
        offset: u32,
    ) -> Vec<MinistryRoute> {
        self.rows
            .iter()
            .filter(|r| {
                if !district.is_empty() && r[0].as_str() != Some(&district) {
                    return false;
                }
                let terms = search_terms(r, &query, &city_name);
                terms.is_empty()
                    || entries(&r[6])
                        .iter()
                        .any(|c| matches(string(&c[1]), &terms))
            })
            .skip(offset as usize)
            .take(25)
            .map(route)
            .collect()
    }

    pub fn cards(
        &self,
        route_id: String,
        city_name: String,
        query: String,
        offset: u32,
    ) -> Vec<MinistryCard> {
        let Some(r) = self.rows.iter().find(|r| r[4].as_str() == Some(&route_id)) else {
            return vec![];
        };
        let terms = search_terms(r, &query, &city_name);
        entries(&r[6])
            .iter()
            .filter(|c| matches(string(&c[1]), &terms))
            .skip(offset as usize)
            .take(25)
            .map(|c| card(&route_id, c))
            .collect()
    }

    pub fn visit(
        &self,
        id: String,
        date: String,
        material: String,
        item_days: Vec<u8>,
        holiday: bool,
    ) -> Option<MinistryVisit> {
        let (diagram, key) = id.strip_prefix("ministry-")?.split_once('-')?;
        let record = self.rows.iter().find(|r| r[4].as_str() == Some(diagram))?;
        let cards = entries(&record[6]);
        let row = if let Some(row) = cards.iter().find(|c| c[3].as_str() == Some(key)) {
            row
        } else {
            let mut matches = cards.iter().filter(|c| identifies(c, key));
            let unique = matches.next()?;
            if matches.next().is_some() {
                return None;
            }
            unique
        };
        let d = date.parse::<LocalDate>().ok()?.naive();
        let day = weekday(d);
        let info = &row[4];
        let mut materials = vec![];
        for material in ["general", "food", "recycling"] {
            let m = &info["materials"][material];
            let days = m["days"]
                .as_array()
                .or_else(|| info["material_days"]["days"][material].as_array());
            if let Some(values) = days {
                materials.push(MinistryMaterial {
                    material: material.into(),
                    days: values
                        .iter()
                        .filter_map(Value::as_u64)
                        .map(|n| n as u8)
                        .collect(),
                    printed_time: string(&m["time"]).into(),
                });
            }
        }
        let material = if material == "garbage" {
            "general"
        } else {
            &material
        };
        let selected = materials.iter().find(|m| m.material == material);
        let corrected =
            info["prefer_local"].as_bool() == Some(true) || !entries(&info["variants"]).is_empty();
        let wrong_year = info["service_year"]
            .as_i64()
            .is_some_and(|y| !date.starts_with(&y.to_string()));
        let unserved = selected.is_some_and(|m| !m.days.contains(&day))
            || (!item_days.is_empty() && !item_days.contains(&day));
        let time = if holiday || corrected || wrong_year || unserved {
            None
        } else {
            selected
                .and_then(|m| material_time(&m.printed_time, day))
                .or_else(|| row[2].as_str().filter(|t| !t.is_empty()).map(str::to_owned))
        };
        let explanation = if holiday {
            bilingual(
                "當天有清運異動，請查閱地方公告。",
                "A municipal service change applies on this date.",
            )
        } else if corrected {
            bilingual(
                "地方班表已更新本站時間，請查看地方站點。",
                "Check the revised municipal timetable for this stop.",
            )
        } else if wrong_year {
            bilingual(
                "所選年份的服務待確認。",
                "Service in the selected year is unconfirmed.",
            )
        } else if unserved {
            bilingual(
                "班表未列所選日期的此類收運。",
                "This pickup is outside the published days for this selection.",
            )
        } else if selected
            .and_then(|m| material_time(&m.printed_time, day))
            .is_some()
        {
            bilingual("所選類別的預定收運時間", "Scheduled time for this material")
        } else if !record[9].is_null() {
            bilingual("路線班表所列時間", "Time on the official route timetable")
        } else {
            bilingual("路線圖所列時間，請向官方班表核對當日類別。","Time on the route diagram. Check the official timetable for this date and material.")
        };
        let mut local_ids: Vec<String> = info["local"]
            .as_str()
            .into_iter()
            .map(str::to_owned)
            .collect();
        local_ids.extend(
            entries(&info["variants"])
                .iter()
                .filter_map(|v| {
                    v.as_str()
                        .or_else(|| v["local"].as_str())
                        .or_else(|| v["id"].as_str())
                })
                .map(str::to_owned),
        );
        let publisher_id = string(&row[3]);
        let junction_streets = if local_ids.is_empty() && !corrected {
            crate::junction::junction_streets(string(&row[1]), "", string(&record[0]))
                .unwrap_or_default()
        } else {
            vec![]
        };
        let index = cards.iter().position(|c| std::ptr::eq(c, row))?;
        let ordered =
            entries(&record[10]).is_empty() && info["route_order_known"].as_bool() != Some(false);
        let previous = ordered
            .then(|| index.checked_sub(1).and_then(|i| cards.get(i)))
            .flatten()
            .map(|c| card(diagram, c));
        let next = ordered
            .then(|| cards.get(index + 1))
            .flatten()
            .map(|c| card(diagram, c));
        Some(MinistryVisit {previous,next,junction_streets,route: route(record), card: card(diagram,row), materials, explanation, time,
            checked: info["materials_reviewed"].as_str().or(record[7].as_str()).unwrap_or_default().into(), local_ids,
            card_url: (!publisher_id.is_empty() && publisher_id.len()<=16 && publisher_id.bytes().all(|b|b.is_ascii_digit())).then(||format!("https://hwms.moenv.gov.tw/dispCore/pmCustom/Route_Cont.aspx?dbid={publisher_id}")) })
    }
}

fn material_time(value: &str, day: u8) -> Option<String> {
    let clean: String = value.chars().filter(|c| !c.is_whitespace()).collect();
    let valid = |s: &str| trash_core::visits::timetable_minute(s).is_some_and(|n| n < 1440);
    if valid(&clean) {
        return Some(clean);
    }
    if let Some((a, b)) = clean.split_once(['-', '~', '～', '–']) {
        if valid(a) && valid(b) && b >= a {
            return Some(format!("{a}–{b}"));
        }
    }
    let parts = clean.strip_prefix("星期")?;
    let weekday = "一二三四五六日".chars().nth(day.checked_sub(1)? as usize)?;
    let mut result = None;
    for part in parts.split("星期") {
        let mut chars = part.chars();
        let name = chars.next()?;
        if !"一二三四五六日".contains(name) {
            return None;
        }
        let clock = chars.as_str().trim_start_matches([':', '：']);
        if !valid(clock) {
            return None;
        }
        if name == weekday && result.replace(clock.to_owned()).is_some() {
            return None;
        }
    }
    result
}
