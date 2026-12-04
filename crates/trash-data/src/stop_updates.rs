use crate::registry::https;
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, path::Path};
use trash_core::rules::LocalDate;

#[derive(Deserialize)]
struct Updates {
    stop: Vec<Update>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    id: String,
    addr: String,
    time: String,
    visit: Option<Visit>,
    stream: String,
    days: Vec<u8>,
    #[serde(default)]
    require_service_days: bool,
    original_days: Option<Vec<u8>>,
    source_url: String,
    published: Option<LocalDate>,
    verified_from: Option<LocalDate>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Visit {
    route: String,
    sequence: u32,
    end_time: String,
}

pub fn restore_source_days(row: &mut Value) -> Result<()> {
    if let Some(prior) = row
        .as_object_mut()
        .context("invalid stop")?
        .remove("days_correction")
    {
        for (stream, correction) in prior.as_object().context("invalid stop correction")? {
            if correction["original_days"].is_null() {
                if let Some(days) = row["days"].as_object_mut() {
                    days.remove(stream);
                }
            } else {
                row["days"][stream] = correction["original_days"].clone();
            }
        }
    }
    Ok(())
}

// Keep the reported values so a 304 response and a fresh download apply the same edits.
pub fn apply(records: &mut [Value], path: &Path) -> Result<()> {
    let mut updates = BTreeMap::new();
    if path.exists() {
        let file: Updates = toml::from_str(&fs::read_to_string(path)?)?;
        for entry in file.stop {
            https(entry.source_url.split('#').next().unwrap_or_default())?;
            ensure!(
                matches!(entry.stream.as_str(), "garbage" | "recycling" | "food"),
                "invalid stream"
            );
            ensure!(
                entry.published.is_some() != entry.verified_from.is_some(),
                "expected one timetable date"
            );
            for days in std::iter::once(&entry.days).chain(entry.original_days.iter()) {
                ensure!(
                    days.iter().all(|d| (1..=7).contains(d))
                        && days.windows(2).all(|p| p[0] < p[1]),
                    "invalid weekdays for {}",
                    entry.id
                );
            }
            ensure!(
                entry.original_days.as_ref() != Some(&entry.days),
                "unchanged stop entry {}",
                entry.id
            );
            let by_stream: &mut BTreeMap<String, Update> =
                updates.entry(entry.id.clone()).or_default();
            ensure!(
                by_stream.insert(entry.stream.clone(), entry).is_none(),
                "duplicate stop correction"
            );
        }
    }
    for row in records {
        restore_source_days(row)?;
        let Some(changes) = updates.remove(row["id"].as_str().context("missing stop id")?) else {
            continue;
        };
        for (stream, change) in changes {
            ensure!(
                row["addr"] == change.addr && row["time"] == change.time,
                "review moved or renumbered stop {}",
                change.id
            );
            if change.require_service_days {
                ensure!(
                    row["service_days"] == json!(change.days) && row.get("note").is_none(),
                    "review changed service weekdays for {}",
                    change.id
                );
            }
            if let Some(visit) = change.visit {
                ensure!(
                    row["route_id"] == visit.route
                        && row["sequence"] == visit.sequence
                        && row["end_time"] == visit.end_time,
                    "review changed route, sequence or end time for {}",
                    change.id
                );
            }
            if row["days"][&stream] == json!(change.days) {
                continue;
            }
            ensure!(
                row["days"][&stream] == json!(change.original_days),
                "review revised weekdays for stop {}",
                change.id
            );
            row["days"][&stream] = json!(change.days);
            let mut evidence =
                json!({"original_days":change.original_days,"source_url":change.source_url});
            if let Some(date) = change.published {
                evidence["published"] = date.to_string().into();
            }
            if let Some(date) = change.verified_from {
                evidence["verified_from"] = date.to_string().into();
            }
            row["days_correction"][&stream] = evidence;
        }
    }
    ensure!(
        updates.is_empty(),
        "review removed stop IDs: {:?}",
        updates.keys()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reviewed_visit_must_keep_its_run_sequence_and_window() {
        let review = tempfile::NamedTempFile::new().unwrap();
        fs::write(
            review.path(),
            r#"
[[stop]]
id = "selected"
addr = "中山一路191號巷口"
time = "18:18"
visit = { route = "29-1", sequence = 9, end_time = "18:23" }
stream = "garbage"
days = [1, 2, 4, 5, 6]
source_url = "https://example.org/weekday-table"
verified_from = 2026-12-04
"#,
        )
        .unwrap();
        let row = json!({"id":"selected", "addr":"中山一路191號巷口", "route_id":"29-1",
            "sequence":9, "time":"18:18", "end_time":"18:23", "days":{"recycling":[2,4,6]}});
        let mut rows = vec![row.clone()];
        apply(&mut rows, review.path()).unwrap();
        let first = rows.clone();
        apply(&mut rows, review.path()).unwrap();
        assert_eq!(first, rows);
        for (key, changed) in [
            ("route_id", json!("29-2")),
            ("sequence", json!(10)),
            ("end_time", json!("18:24")),
        ] {
            let mut different = row.clone();
            different[key] = changed;
            assert!(apply(&mut [different], review.path()).is_err());
        }
    }
}
