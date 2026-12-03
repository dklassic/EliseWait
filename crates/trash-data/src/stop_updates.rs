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
    stream: String,
    days: Vec<u8>,
    original_days: Vec<u8>,
    source_url: String,
    published: LocalDate,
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
            for days in [&entry.days, &entry.original_days] {
                ensure!(
                    days.iter().all(|d| (1..=7).contains(d))
                        && days.windows(2).all(|p| p[0] < p[1]),
                    "invalid weekdays for {}",
                    entry.id
                );
            }
            ensure!(
                entry.original_days != entry.days,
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
        if let Some(prior) = row
            .as_object_mut()
            .context("invalid stop")?
            .remove("days_correction")
        {
            for (stream, correction) in prior.as_object().context("invalid stop correction")? {
                row["days"][stream] = correction["original_days"].clone();
            }
        }
        let Some(changes) = updates.remove(row["id"].as_str().context("missing stop id")?) else {
            continue;
        };
        for (stream, change) in changes {
            ensure!(
                row["addr"] == change.addr && row["time"] == change.time,
                "review moved or renumbered stop {}",
                change.id
            );
            if row["days"][&stream] == json!(change.days) {
                continue;
            }
            ensure!(
                row["days"][&stream] == json!(change.original_days),
                "review revised weekdays for stop {}",
                change.id
            );
            row["days"][&stream] = json!(change.days);
            row["days_correction"][&stream] = json!({"original_days":change.original_days,"source_url":change.source_url,"published":change.published.to_string()});
        }
    }
    ensure!(
        updates.is_empty(),
        "review removed stop IDs: {:?}",
        updates.keys()
    );
    Ok(())
}
