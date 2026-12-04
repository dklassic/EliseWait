use crate::adapters::{hash, time, Import};
use crate::district_points::district_mismatches;
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
struct Release {
    success: bool,
    #[serde(rename = "errorCode")]
    error_code: i64,
    data: Vec<Stop>,
}

#[derive(Deserialize)]
struct Stop {
    #[serde(rename = "Seq")]
    source_sequence: u64,
    #[serde(rename = "責任區")]
    responsibility: String,
    #[serde(rename = "車次")]
    run: String,
    #[serde(rename = "回收日")]
    recycling_days: String,
    #[serde(rename = "停留時間")]
    window: String,
    #[serde(rename = "停留地點")]
    address: String,
    #[serde(rename = "行政區")]
    district: String,
    #[serde(rename = "村里")]
    village: String,
    #[serde(rename = "緯度")]
    lat: Option<String>,
    #[serde(rename = "經度")]
    lon: Option<String>,
}

fn coordinate(text: Option<&str>) -> Option<f64> {
    text?.trim().parse::<f64>().ok().filter(|v| v.is_finite())
}

pub fn normalize(bytes: &[u8], out: &mut Import) -> Result<()> {
    let mut release: Release =
        serde_json::from_slice(bytes).context("invalid Gushan stop release")?;
    ensure!(
        release.success && release.error_code == 0 && !release.data.is_empty(),
        "Gushan stop download failed or was empty"
    );
    // Seq numbers the entire release. Keep its relative order within each
    // responsibility area and trip, even if two listed clock times disagree.
    release.data.sort_by_key(|row| row.source_sequence);
    let mut previous = 0;
    let mut sequences = BTreeMap::new();
    let mut rows = Vec::with_capacity(release.data.len());
    let mut missing = 0;
    for stop in release.data {
        ensure!(
            stop.source_sequence > previous,
            "duplicate or zero Gushan source sequence"
        );
        previous = stop.source_sequence;
        let district = stop.district.trim();
        let zone = stop.responsibility.trim();
        let run = stop.run.trim();
        let address = stop.address.trim();
        let village = stop.village.trim();
        ensure!(
            district == "鼓山區"
                && !zone.is_empty()
                && !run.is_empty()
                && !address.is_empty()
                && !village.is_empty(),
            "incomplete or wrong-district Gushan stop {previous}"
        );
        let route_id = format!("{district}-{zone}-{run}");
        let rank = sequences.entry(route_id.clone()).or_insert(0_u64);
        *rank += 1;
        let (arrive, depart) = stop
            .window
            .split_once(['-', '~', '～', '－'])
            .context("missing Gushan stop window")?;
        let start = time(arrive.trim())?;
        let end = time(depart.trim())?;
        ensure!(
            end >= start,
            "reversed Gushan time window at row {previous}"
        );
        // A new source row renumbers later Seq values. Saved stops should
        // survive that insertion, so use the visit's local identity instead.
        let key = hash(
            [&route_id, village, address, &start]
                .join("\u{1f}")
                .as_bytes(),
        );
        let point = coordinate(stop.lat.as_deref()).zip(coordinate(stop.lon.as_deref()));
        if point.is_none() {
            missing += 1;
        }
        let (lat, lon) = point.unzip();
        let mut row = json!({
            "id": format!("gushan-{}", &key[..20]), "district": district, "route_id": route_id,
            "route": format!("{zone} · {run}"), "responsibility": zone, "run": run,
            "sequence": *rank, "source_sequence": previous, "village": village, "addr": address,
            "time": start, "end_time": end, "lat": lat, "lon": lon,
        });
        if !stop.recycling_days.trim().is_empty() {
            let mut days = BTreeSet::new();
            for label in stop.recycling_days.split('、') {
                let day = ["一", "二", "三", "四", "五", "六", "日"]
                    .iter()
                    .position(|&d| d == label.trim())
                    .context("unrecognized Gushan recycling weekday")?
                    + 1;
                ensure!(days.insert(day), "duplicate Gushan recycling weekday");
            }
            row["days"] = json!({"recycling": days});
        }
        rows.push(row);
    }
    let mismatches = district_mismatches("kaohsiung", &rows)?;
    out.district_mismatches += mismatches.len();
    for index in mismatches {
        rows[index]["lat"] = Value::Null;
        rows[index]["lon"] = Value::Null;
    }
    out.missing_coordinates += missing;
    out.records.extend(rows);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stop(seq: u64, address: &str, clock: &str) -> Value {
        json!({"Seq":seq,"責任區":"三","車次":"1","回收日":"五、二","停留時間":clock,
               "停留地點":address,"行政區":"鼓山區","村里":"龍水里",
               "經度":"120.2846601","緯度":"22.6515079"})
    }

    #[test]
    fn keeps_source_order_known_days_and_only_district_matched_points() {
        let mut later = stop(19, "另點", "16:00-16:05");
        later["經度"] = "121.5".into();
        later["回收日"] = "".into();
        let first = stop(15, "路口", "16:04-16:06");
        let data = json!({"success":true,"errorCode":0,"data":[later,first]});
        let mut out = Import::default();
        normalize(&serde_json::to_vec(&data).unwrap(), &mut out).unwrap();
        let first = &out.records[0];
        assert_eq!(first["route_id"], "鼓山區-三-1");
        assert_eq!(first["source_sequence"], 15);
        assert_eq!(first["sequence"], 1);
        assert_eq!(first["days"], json!({"recycling":[2,5]}));
        assert!(first["lat"].is_number());
        let second = &out.records[1];
        assert_eq!(second["sequence"], 2);
        assert_eq!(second["time"], "16:00");
        assert!(second.get("days").is_none());
        assert!(second["lat"].is_null() && second["lon"].is_null());
        assert_eq!(out.district_mismatches, 1);
    }
}
