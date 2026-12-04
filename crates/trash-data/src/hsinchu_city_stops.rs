use crate::adapters::{hash, Import};
use anyhow::{ensure, Context, Result};
use chrono::NaiveTime;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
struct Stop {
    #[serde(rename = "縣市別代碼")]
    city: String,
    #[serde(rename = "班別")]
    shift: String,
    #[serde(rename = "清運路線名稱")]
    route: String,
    #[serde(rename = "順序")]
    sequence: u32,
    #[serde(rename = "清潔公車停置地點")]
    address: String,
    #[serde(rename = "預估到達時間")]
    start: String,
    #[serde(rename = "預估離開時間")]
    end: String,
    #[serde(rename = "回收日_星期幾")]
    recycling: String,
    #[serde(rename = "車號")]
    plate: String,
}

fn weekday(c: char) -> Option<u8> {
    "一二三四五六日"
        .chars()
        .position(|day| c == day)
        .map(|i| i as u8 + 1)
        .or_else(|| {
            c.to_digit(10)
                .filter(|day| (1..=7).contains(day))
                .map(|day| day as u8)
        })
}

fn day_list(value: &str) -> Option<BTreeSet<u8>> {
    let days: BTreeSet<_> = value
        .chars()
        .filter(|c| !matches!(c, '、' | '，' | ',' | '.' | '周' | '週' | ' '))
        .map(weekday)
        .collect::<Option<_>>()?;
    (!days.is_empty()).then_some(days)
}

fn route_days(route: &str) -> Option<BTreeSet<u8>> {
    // E.g. 次、下午周一、四路線, or a separately named Sunday run.
    let (_, tail) = route.split_once(['周', '週'])?;
    if tail.starts_with("日清") {
        return Some(BTreeSet::from([7]));
    }
    let annotation = tail.trim_end_matches([')', '）']);
    day_list(annotation.strip_suffix("路線").unwrap_or(annotation))
}

fn address_days(address: &str) -> Option<BTreeSet<u8>> {
    for part in address.split(['(', '（']).skip(1) {
        let note = part.split([')', '）']).next()?.trim();
        if note.starts_with("每週")
            || note.ends_with("收運")
            || (note.contains('、') && !note.chars().any(|c| c.is_ascii_digit()))
        {
            let note = note.strip_prefix("每週").unwrap_or(note);
            if let Some(days) = day_list(note.strip_suffix("收運").unwrap_or(note)) {
                return Some(days);
            }
        }
    }
    // One stop publishes its weekday restriction directly after the street name.
    let suffix = address.strip_suffix("收運")?;
    let start = suffix.rfind(|c| weekday(c).is_none() && c != '、')?;
    day_list(&suffix[start..].chars().skip(1).collect::<String>())
}

fn minutes(raw: &str) -> Result<String> {
    let value = NaiveTime::parse_from_str(raw, "%H:%M:%S")?;
    ensure!(
        raw.ends_with(":00"),
        "stop time no longer has minute precision"
    );
    Ok(value.format("%H:%M").to_string())
}

#[derive(Deserialize)]
struct HouseNumberRegister {
    catalog: String,
    points: BTreeMap<String, HouseNumber>,
}

#[derive(Deserialize)]
struct HouseNumber {
    district: String,
    village: String,
    lat: f64,
    lon: f64,
}

// The index is keyed by the complete, original EPB stop address. If a weekly
// revision changes a landmark or qualifier, its old reference point falls away.
pub fn apply_house_numbers(rows: &mut [Value]) -> Result<()> {
    let register: HouseNumberRegister = serde_json::from_str(include_str!(
        "../../../data/stop-locations/hsinchu-city.json"
    ))?;
    for row in rows.iter_mut() {
        let point = row["addr"]
            .as_str()
            .and_then(|addr| register.points.get(addr));
        let fields = row.as_object_mut().context("invalid Hsinchu stop")?;
        fields.insert("district".into(), json!(""));
        fields.insert("lat".into(), Value::Null);
        fields.insert("lon".into(), Value::Null);
        for key in ["village", "point_basis", "point_source_url"] {
            fields.remove(key);
        }
        if let Some(p) = point {
            fields.insert("district".into(), json!(p.district));
            fields.insert("village".into(), json!(p.village));
            fields.insert("lat".into(), json!(p.lat));
            fields.insert("lon".into(), json!(p.lon));
            fields.insert("point_basis".into(), json!("house_number"));
            fields.insert("point_source_url".into(), json!(register.catalog));
        }
    }
    Ok(())
}

pub fn normalize(bytes: &[u8], out: &mut Import) -> Result<()> {
    let start_index = out.records.len();
    let mut csv = csv::ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(bytes);
    for entry in csv.deserialize::<Stop>() {
        let stop = entry?;
        ensure!(
            stop.city == "10018"
                && !stop.route.is_empty()
                && !stop.shift.is_empty()
                && stop.sequence > 0
                && !stop.address.is_empty(),
            "invalid Hsinchu City stop"
        );
        let route_id = format!(
            "hsinchu-{}",
            &hash(format!("{}\u{1f}{}", stop.shift, stop.route).as_bytes())[..20]
        );
        let start = minutes(&stop.start)?;
        let end = minutes(&stop.end)?;
        ensure!(start <= end, "inverted Hsinchu window");
        let id =
            hash(format!("{route_id}\u{1f}{}\u{1f}{}", stop.address, stop.sequence).as_bytes());
        let mut row = json!({"id":format!("hsinchu-{}", &id[..20]),"route_id":route_id,"route":stop.route,"run":stop.shift,
            "sequence":stop.sequence,"district":"","addr":stop.address,"time":start,"end_time":end,"lat":null,"lon":null});
        if !stop.plate.is_empty() {
            row["scheduled_plate"] = stop.plate.into();
        }
        let schedule = match (address_days(&stop.address), route_days(&stop.route)) {
            (Some(a), Some(b)) => Some(a.intersection(&b).copied().collect::<BTreeSet<_>>()),
            (a, b) => a.or(b),
        };
        // Holiday-qualified stops remain searchable by their full printed address.
        // The weekly flags alone cannot say whether a particular date qualifies.
        if schedule.as_ref().is_some_and(BTreeSet::is_empty) {
            row["note"] = "站點與路線註記的收運日不一致，請洽清潔隊。 The stop and route list different collection days. Confirm with the cleaning team.".into();
        } else if !stop.address.contains("國定假日停收") {
            if let Some(days) = &schedule {
                row["days"]["garbage"] = json!(days);
            }
            if stop.address.contains("無資收車") {
                row["days"]["recycling"] = json!([]);
            } else if !stop.recycling.is_empty() {
                let mut days =
                    day_list(&stop.recycling).context("invalid Hsinchu recycling weekday")?;
                if let Some(allowed) = &schedule {
                    days.retain(|day| allowed.contains(day));
                }
                row["days"]["recycling"] = json!(days);
            }
        }
        out.records.push(row);
    }
    apply_house_numbers(&mut out.records[start_index..])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_shift_and_address_weekdays() {
        assert_eq!(
            route_days("新香街(次、下午周一、周五)"),
            Some(BTreeSet::from([1, 5]))
        );
        assert_eq!(route_days("1-16週日清一班"), Some(BTreeSet::from([7])));
        assert_eq!(route_days("新香街(次、下午)"), None);
        assert_eq!(
            address_days("那魯灣街二、四、六收運"),
            Some(BTreeSet::from([2, 4, 6]))
        );
        assert_eq!(
            address_days("中華路6段392號（二、四、六）"),
            Some(BTreeSet::from([2, 4, 6]))
        );
        assert_eq!(address_days("中華路6段392號"), None);
    }
}
