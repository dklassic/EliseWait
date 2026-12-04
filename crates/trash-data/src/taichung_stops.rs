use crate::adapters::{hash, time, Import};
use anyhow::{bail, ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
struct SourceRow {
    area: String,
    village: String,
    caption: String,
    car_licence: String,
    task_type: String,
    #[serde(flatten)]
    clocks: BTreeMap<String, String>,
}

#[derive(Ord, PartialOrd, Eq, PartialEq)]
struct Stop {
    district: String,
    village: String,
    address: String,
    plate: String,
    method: String,
}

#[derive(Default)]
struct Days {
    garbage: BTreeSet<u8>,
    recycling: BTreeSet<u8>,
}

type Timetable = BTreeMap<(String, Option<String>), Days>;

#[derive(Deserialize)]
struct HouseNumberRegister {
    catalog: String,
    points: BTreeMap<String, [f64; 2]>,
}

fn stop_group_id(
    district: &str,
    village: &str,
    address: &str,
    plate: &str,
    method: &str,
) -> String {
    let key = hash(
        [district, village, address, plate, method]
            .join("\u{1f}")
            .as_bytes(),
    );
    format!("taichung-{}", &key[..20])
}

pub fn apply_house_numbers(rows: &mut [Value]) -> Result<()> {
    let register: HouseNumberRegister =
        serde_json::from_str(include_str!("../../../data/stop-locations/taichung.json"))?;
    for row in rows {
        // The stop-group ID hashes the district, village, full address, plate and
        // service method. A changed weekly assignment cannot inherit an old pin.
        let group = stop_group_id(
            row["district"]
                .as_str()
                .context("missing Taichung district")?,
            row["village"]
                .as_str()
                .context("missing Taichung village field")?,
            row["addr"].as_str().context("missing Taichung address")?,
            row["scheduled_plate"].as_str().unwrap_or(""),
            row["route"].as_str().context("missing Taichung method")?,
        );
        ensure!(
            row["route_id"] == group,
            "Taichung stop ID disagrees with its address or vehicle assignment"
        );
        let point = register.points.get(&group);
        let fields = row.as_object_mut().context("invalid Taichung stop")?;
        fields.remove("point_basis");
        fields.remove("point_source_url");
        fields.insert("lat".into(), Value::Null);
        fields.insert("lon".into(), Value::Null);
        if let Some([lat, lon]) = point {
            fields.insert("lat".into(), json!(lat));
            fields.insert("lon".into(), json!(lon));
            fields.insert("point_basis".into(), json!("house_number"));
            fields.insert("point_source_url".into(), json!(register.catalog));
        }
    }
    Ok(())
}

pub fn normalize(bytes: &[u8], out: &mut Import) -> Result<()> {
    let before = out.records.len();
    let source: Vec<SourceRow> = serde_json::from_slice(bytes)?;
    let mut stops: BTreeMap<Stop, Timetable> = BTreeMap::new();
    for row in source {
        let method = row.task_type.trim();
        match method {
            "往廠" => continue,
            "沿街" | "定點" => (),
            _ => bail!("unknown Taichung collection method {method:?}"),
        }
        // These published movements to the incinerator are also occasionally
        // labelled as curbside/fixed. They are not residential collection stops.
        if matches!(row.caption.trim(), "進焚化廠號" | "焚化廠號" | "焚化廠號號") {
            continue;
        }
        ensure!(
            !row.area.trim().is_empty() && !row.caption.trim().is_empty(),
            "incomplete Taichung stop"
        );
        let stop = Stop {
            district: row.area.trim().to_owned(),
            village: row.village.trim().to_owned(),
            address: row.caption.trim().to_owned(),
            plate: row.car_licence.trim().to_owned(),
            method: method.to_owned(),
        };
        let timetable = stops.entry(stop).or_default();
        // The publisher gives independent start/end times for each weekday and material.
        // Identical windows share a visit; two visits at one address can have different days.
        for stream in ["g", "r"] {
            for day in 1..=7 {
                let key = format!("{stream}_d{day}_time");
                let start = row
                    .clocks
                    .get(&format!("{key}_s"))
                    .context("missing Taichung start-time column")?
                    .trim();
                let end = row
                    .clocks
                    .get(&format!("{key}_e"))
                    .context("missing Taichung end-time column")?
                    .trim();
                if start.is_empty() {
                    continue;
                }
                let start = time(start)?;
                let end = (!end.is_empty()).then(|| time(end)).transpose()?;
                ensure!(
                    end.as_ref().is_none_or(|e| *e >= start),
                    "inverted Taichung window"
                );
                let days = timetable.entry((start, end)).or_default();
                if stream == "g" {
                    days.garbage.insert(day);
                } else {
                    days.recycling.insert(day);
                }
            }
        }
    }
    for (s, windows) in stops {
        // The dataset has a plate, but no route, stop sequence or coordinates.
        // Group only visits to this same stop on the published vehicle and service.
        let route_id = stop_group_id(&s.district, &s.village, &s.address, &s.plate, &s.method);
        for (i, ((start, end), days)) in windows.into_iter().enumerate() {
            let id = format!(
                "{route_id}-{}-{}",
                start.replace(':', ""),
                end.as_deref().unwrap_or("").replace(':', "")
            );
            let mut row = json!({"id":id,"route_id":route_id,"route":s.method,"route_order_known":false,
                "district":s.district,"village":s.village,"addr":s.address,"sequence":i+1,"time":start,
                "lat":null,"lon":null,"days":{"garbage":days.garbage,"recycling":days.recycling}});
            if let Some(t) = end {
                row["end_time"] = t.into();
            }
            if !s.plate.is_empty() {
                row["scheduled_plate"] = s.plate.clone().into();
            }
            out.records.push(row);
        }
    }
    apply_house_numbers(&mut out.records[before..])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_only_the_reviewed_address_and_assignment() {
        let mut rows = [
            json!({"route_id":"taichung-c09ba17da90a3c587598", "district":"豐原區",
            "village":"鎌村里", "addr":"鎌村路271巷144號", "scheduled_plate":"KED-9067", "route":"沿街"}),
        ];
        apply_house_numbers(&mut rows).unwrap();
        assert_eq!(rows[0]["point_basis"], "house_number");
        assert_eq!(rows[0]["lat"], json!(24.2303758));
        rows[0]["addr"] = "鎌村路271巷145號".into();
        assert!(apply_house_numbers(&mut rows).is_err());
    }

    #[test]
    fn preserves_independent_stream_windows_and_excludes_depot_movements() {
        let mut stop = json!({"area":"西區","village":"里","caption":"市民路5號","car_licence":"TEST","task_type":"沿街"});
        for day in 1..=7 {
            for prefix in ["g", "r"] {
                for end in ["s", "e"] {
                    stop[format!("{prefix}_d{day}_time_{end}")] = "".into();
                }
            }
        }
        stop["g_d1_time_s"] = "9:01".into();
        stop["g_d1_time_e"] = "09:02".into();
        stop["r_d2_time_s"] = "10:15".into();
        stop["g_d4_time_s"] = "09:01".into();
        stop["g_d4_time_e"] = "09:02".into();
        stop["g_d3_time_e"] = "10:00".into();
        let mut haul = stop.clone();
        haul["task_type"] = "往廠".into();
        let mut out = Import::default();
        normalize(
            &serde_json::to_vec(&json!([stop.clone(), stop, haul])).unwrap(),
            &mut out,
        )
        .unwrap();
        assert_eq!(out.records.len(), 2);
        assert_eq!(
            out.records[0]["days"],
            json!({"garbage":[1,4],"recycling":[]})
        );
        assert_eq!(
            out.records[1]["days"],
            json!({"garbage":[],"recycling":[2]})
        );
        assert!(out.records[1].get("end_time").is_none());
        assert_eq!(out.records[0]["route_order_known"], false);
        assert!(out.records[0]["lat"].is_null());
    }
}
