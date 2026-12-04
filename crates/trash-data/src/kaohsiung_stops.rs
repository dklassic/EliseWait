use crate::adapters::{hash, time, Import};
use crate::district_points::district_mismatches;
use anyhow::{ensure, Context, Result};
use csv::{ReaderBuilder, Trim};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

const FIELDS: [&str; 9] = [
    "責任區",
    "車次",
    "回收日",
    "停留時間",
    "停留地點",
    "行政區",
    "村里",
    "經度",
    "緯度",
];

#[derive(Deserialize)]
struct Stop {
    #[serde(default, rename = "Seq")]
    source_sequence: Option<u64>,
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
    team: String,
    #[serde(rename = "村里")]
    village: String,
    #[serde(rename = "緯度")]
    lat: String,
    #[serde(rename = "經度")]
    lon: String,
}

pub fn resource(part: &str) -> Result<(&str, &str)> {
    let (dataset, team) = part
        .split_once('-')
        .context("expected district dataset ID and service team")?;
    ensure!(
        dataset.len() == 6 && dataset.bytes().all(|c| c.is_ascii_digit()) && team.ends_with('區'),
        "invalid Kaohsiung district source {part}"
    );
    Ok((dataset, team))
}

fn district(team: &str) -> &str {
    match team {
        "三民東區" | "三民西區" => "三民區",
        "北鳳山區" | "南鳳山區" => "鳳山區",
        other => other,
    }
}

fn coordinate(text: &str) -> Option<f64> {
    text.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn clock(value: &str) -> Option<String> {
    let text = value.replace('：', ":");
    time(&text.split(':').map(str::trim).collect::<Vec<_>>().join(":")).ok()
}

fn window(value: &str) -> Option<(String, Option<String>)> {
    let (start, end) = value
        .split_once(['-', '~', '～', '－'])
        .unwrap_or((value, ""));
    let start = clock(start)?;
    let end = clock(end).filter(|end| end >= &start);
    Some((start, end))
}

fn recycling(value: &str) -> Result<Option<BTreeSet<usize>>> {
    if value.is_empty() || value == "0" {
        return Ok(None);
    }
    let mut days = BTreeSet::new();
    for label in value.split('、') {
        let day = ["一", "二", "三", "四", "五", "六", "日"]
            .iter()
            .position(|&s| s == label.trim())
            .context("unrecognized city recycling weekday")?
            + 1;
        ensure!(days.insert(day), "duplicate recycling weekday");
    }
    Ok(Some(days))
}

pub fn normalize(part: &str, bytes: &[u8], out: &mut Import) -> Result<()> {
    let (dataset, team) = resource(part)?;
    let mut reader = ReaderBuilder::new().trim(Trim::All).from_reader(bytes);
    let headers = reader.headers()?;
    ensure!(
        FIELDS.iter().all(|f| headers.iter().any(|h| h == *f)),
        "missing city stop fields for {part}"
    );
    let has_sequence = headers.iter().any(|h| h == "Seq");
    let mut rows = Vec::<Value>::new();
    let mut visits = BTreeMap::<String, usize>::new();
    let mut counts = BTreeMap::new();
    let mut partial = BTreeSet::new();
    let mut stops = Vec::new();
    for (i, row) in reader.deserialize::<Stop>().enumerate() {
        let row = row.with_context(|| format!("invalid row {} in {part}", i + 1))?;
        // The official Daliao, Sanmin West and other tables also contain padding
        // or another service team's rows. Only import the named release's team.
        if row.team == team {
            let seq = if has_sequence {
                row.source_sequence
                    .context("missing city source sequence")?
            } else {
                (i + 1) as u64
            };
            stops.push((seq, row));
        }
    }
    stops.sort_by_key(|(seq, _)| *seq);
    let mut prior = 0;
    for (seq, stop) in stops {
        ensure!(seq > prior, "duplicate or zero source sequence on {part}");
        prior = seq;
        let zone = stop.responsibility;
        let run = stop.run;
        let route_id = format!("{team}-{zone}-{run}");
        let timed_visit =
            window(&stop.window).filter(|_| !zone.is_empty() && !stop.address.is_empty());
        let Some((start, end)) = timed_visit else {
            partial.insert(route_id);
            continue;
        };
        let key = hash(
            [
                route_id.as_str(),
                stop.village.as_str(),
                stop.address.as_str(),
                start.as_str(),
            ]
            .join("\u{1f}")
            .as_bytes(),
        );
        // This is the deployed identity for Gushan deep links, reminders and corrections.
        let prefix = if team == "鼓山區" {
            "gushan"
        } else {
            "kaohsiung"
        };
        let id = format!("{prefix}-{}", &key[..20]);
        let point = coordinate(&stop.lat).zip(coordinate(&stop.lon));
        let (lat, lon) = point.unzip();
        let days = recycling(&stop.recycling_days)?;
        if let Some(&index) = visits.get(&id) {
            // Absorb duplicated release blocks. A conflict only withholds the
            // contested field, preserving the independently identifiable visit.
            let prev = &mut rows[index];
            if prev["lat"] != json!(lat) || prev["lon"] != json!(lon) {
                prev["lat"] = Value::Null;
                prev["lon"] = Value::Null;
            }
            if prev["end_time"] != json!(end) {
                prev.as_object_mut().unwrap().remove("end_time");
            }
            if prev["days"]["recycling"] != json!(days) {
                prev.as_object_mut().unwrap().remove("days");
            }
            continue;
        }
        let rank = counts.entry(route_id.clone()).or_insert(0_u64);
        *rank += 1;
        let label = if run.is_empty() {
            zone.clone()
        } else {
            format!("{zone} · {run}")
        };
        let mut row = json!({"id":id,"district":district(team),"responsibility":zone,"run":run,
            "route_id":route_id,"route":label,"sequence":*rank,"source_part":part,
            "source_url":format!("https://data.gov.tw/dataset/{dataset}"),
            "village":stop.village,"addr":stop.address,"time":start,"lat":lat,"lon":lon});
        if has_sequence {
            row["source_sequence"] = seq.into();
        }
        if !has_sequence || run.is_empty() {
            row["route_order_known"] = false.into();
        }
        if let Some(day) = days {
            row["days"] = json!({"recycling":day});
        }
        if let Some(end) = end {
            row["end_time"] = end.into();
        }
        visits.insert(id, rows.len());
        rows.push(row);
    }
    ensure!(
        !rows.is_empty(),
        "no timed stops in the named district release {part}"
    );
    for row in &mut rows {
        if partial.contains(row["route_id"].as_str().unwrap()) {
            row["route_complete"] = false.into();
        }
    }
    out.missing_coordinates += rows.iter().filter(|r| r["lat"].is_null()).count();
    let mismatches = district_mismatches("kaohsiung", &rows)?;
    out.district_mismatches += mismatches.len();
    for index in mismatches {
        rows[index]["lat"] = Value::Null;
        rows[index]["lon"] = Value::Null;
    }
    out.records.extend(rows);
    Ok(())
}

/// Locally reviewed publications have separate provenance and no weekly download.
#[derive(Deserialize)]
pub struct TownshipEdition {
    pub sources: Value,
    pub records: Vec<Value>,
}

pub fn township_edition() -> Result<TownshipEdition> {
    let edition: TownshipEdition =
        serde_json::from_slice(&std::fs::read("data/reviewed-stops/kaohsiung.json")?)?;
    let mut counts = BTreeMap::new();
    let mut ids = BTreeSet::new();
    for row in &edition.records {
        let key = row["reviewed_source"]
            .as_str()
            .context("missing township publication")?;
        let source = edition
            .sources
            .get(key)
            .context("unknown township publication")?;
        ensure!(
            row["source_url"] == source["url"]
                && row["source_part"].is_null()
                && row["lat"].is_null()
                && row["lon"].is_null()
                && ids.insert(row["id"].as_str().context("missing township visit ID")?),
            "incorrect township visit provenance or duplicate visit"
        );
        *counts.entry(key).or_insert(0_u64) += 1;
    }
    for (key, source) in edition
        .sources
        .as_object()
        .context("missing township sources")?
    {
        ensure!(
            counts.get(key.as_str()).copied() == source["count"].as_u64()
                && source["license_url"]
                    .as_str()
                    .is_some_and(|url| url.starts_with("https://")),
            "incorrect township source evidence for {key}"
        );
    }
    Ok(edition)
}

pub fn validate_townships(snapshot: &Value, rows: &[Value]) -> Result<()> {
    let edition = township_edition()?;
    let actual = rows.iter().filter(|r| r.get("reviewed_source").is_some());
    ensure!(
        snapshot["reviewed_sources"] == edition.sources && actual.eq(&edition.records),
        "reviewed district timetables changed; reimport Kaohsiung"
    );
    Ok(())
}

/// Verify the release's per-member attribution and retained visit counts against
/// the source registry, including the official service-team / township split.
pub fn validate_members(
    resources: &BTreeMap<String, String>,
    parts: &serde_json::Map<String, Value>,
    rows: &[Value],
) -> Result<()> {
    let mut counts = BTreeMap::new();
    for row in rows
        .iter()
        .filter(|row| row.get("reviewed_source").is_none())
    {
        let part = row["source_part"]
            .as_str()
            .context("district visit missing source member")?;
        let (dataset, team) = resource(part)?;
        ensure!(
            resources.contains_key(part)
                && row["district"] == district(team)
                && row["source_url"] == format!("https://data.gov.tw/dataset/{dataset}")
                && row["route_id"]
                    .as_str()
                    .is_some_and(|id| id.starts_with(&format!("{team}-"))),
            "incorrect city district attribution on {}",
            row["id"]
        );
        *counts.entry(part).or_insert(0_u64) += 1;
    }
    for part in resources.keys() {
        let count = counts
            .get(part.as_str())
            .context("empty district schedule member")?;
        ensure!(
            parts[part]["count"].as_u64() == Some(*count),
            "incorrect visit count for {part}"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn district_csv_preserves_ids_and_membership_and_withholds_ambiguous_fields() {
        let csv = "Seq,責任區,車次,回收日,停留時間,停留地點,行政區,村里,經度,緯度\n\
1,三,1,五、二,16:04-16:06,路口,鼓山區,龍水里,120.2846601,22.6515079\n\
2,三,1,五、二,16:04-16:06,路口,鼓山區,龍水里,120.285,22.6515\n\
3,三,1,,16：10,另點,鼓山區,龍水里,121.5,22.6\n\
4,三,1,,bad,不明時間,鼓山區,龍水里,,\n\
5,三,1,六,16:12,他區,左營區,龍水里,,\n";
        let mut out = Import::default();
        normalize("107056-鼓山區", csv.as_bytes(), &mut out).unwrap();
        assert_eq!(out.records.len(), 2);
        let first = &out.records[0];
        assert_eq!(
            first["id"],
            format!(
                "gushan-{}",
                &hash("鼓山區-三-1\u{1f}龍水里\u{1f}路口\u{1f}16:04".as_bytes())[..20]
            )
        );
        assert_eq!(first["days"], json!({"recycling":[2,5]}));
        assert!(first["lat"].is_null() && first["lon"].is_null());
        assert_eq!(first["route_complete"], false);
        let second = &out.records[1];
        assert_eq!(second["sequence"], 2);
        assert_eq!(second["source_sequence"], 3);
        assert_eq!(second["time"], "16:10");
        assert!(second.get("end_time").is_none() && second.get("days").is_none());
        assert_eq!(out.district_mismatches, 1);
        assert!(normalize("107039-杉林區", csv.as_bytes(), &mut out).is_err());
    }
}
