//! Summarize named local records at their published scope without counting the same
//! citywide evidence again for every district in the municipality.
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use std::{collections::BTreeMap, io};
use trash_core::rules::{RuleFile, RuleQuery};

pub fn run() -> Result<()> {
    let mut file: RuleFile = serde_json::from_reader(io::stdin().lock())?;
    file.validate().map_err(anyhow::Error::msg)?;
    let mut by_item = BTreeMap::new();
    for row in std::mem::take(&mut file.rule) {
        by_item
            .entry(row.item.clone())
            .or_insert_with(Vec::new)
            .push(row);
    }
    let mut counts = BTreeMap::from([
        ("agreement", 0),
        ("exception", 0),
        ("local-only", 0),
        ("evidence-only", 0),
        ("superseded", 0),
        ("supporting", 0),
        ("inactive", 0),
    ]);
    let mut exceptions = Vec::new();
    let mut total = 0;
    for (item, rows) in by_item {
        file.rule = rows;
        for source in file.rule.iter().filter(|r| r.is_named()) {
            total += 1;
            let q = RuleQuery {
                area: &file.area,
                item: &item,
                date: file.reviewed,
                district: source.district.as_deref(),
                village: source.village.as_deref(),
                condition: source.condition.as_deref(),
            };
            if source.effective_from.is_some_and(|d| d > q.date)
                || source.effective_to.is_some_and(|d| d < q.date)
            {
                counts.entry("inactive").and_modify(|n| *n += 1);
                continue;
            }
            let resolved = file.resolve_guidance(q).map_err(anyhow::Error::msg)?;
            ensure!(
                !resolved.is_empty(),
                "missing active guidance for {}/{} at {}",
                file.area,
                item,
                q.date
            );
            let found = resolved.iter().find(|record| {
                record
                    .catalog_evidence
                    .is_some_and(|r| std::ptr::eq(r, source))
                    || std::ptr::eq(record.rule.as_ref(), source)
            });
            let Some(answer) = found else {
                let supporting = resolved.iter().any(|record| {
                    record
                        .item_evidence
                        .is_some_and(|r| std::ptr::eq(r, source))
                });
                *counts
                    .get_mut(if supporting {
                        "supporting"
                    } else {
                        "superseded"
                    })
                    .unwrap() += 1;
                continue;
            };
            let relation = serde_json::to_value(answer.catalog_relation)?;
            let key = relation
                .as_str()
                .ok_or_else(|| anyhow::anyhow!("missing classification for {item}"))?;
            *counts.get_mut(key).expect("known comparison result") += 1;
            if key == "exception" {
                let mut detail = json!({"item":item, "source_url":source.source_url, "stream":answer.rule.stream,
                    "action_kind":answer.rule.action_kind});
                for (name, value) in [
                    ("source_name", source.source_name.as_ref()),
                    ("district", source.district.as_ref()),
                    ("village", source.village.as_ref()),
                    ("condition", source.condition.as_ref()),
                    ("pickup_stream", answer.rule.pickup_stream.as_ref()),
                ] {
                    if let Some(text) = value {
                        detail[name] = Value::String(text.clone());
                    }
                }
                if !answer.rule.days.is_empty() {
                    detail["days"] = json!(answer.rule.days);
                }
                if let Some(tag) = file.material_rule(q) {
                    detail["material"] = json!({"choice": tag.guide_choice, "stream": tag.stream,
                        "action_kind": tag.action_kind, "pickup_stream": tag.pickup_stream,
                        "days": tag.days, "source_url": tag.source_url});
                }
                exceptions.push(detail);
            }
        }
    }
    ensure!(
        counts.values().sum::<usize>() == total,
        "unaccounted municipal rule"
    );
    println!(
        "{}",
        serde_json::to_string(&json!({"as_of":file.reviewed, "named_records":total,
        "counts":counts, "exceptions":exceptions}))?
    );
    Ok(())
}
