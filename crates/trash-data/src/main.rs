mod adapters;
mod authored;
mod district_points;
mod guide_items;
mod house_numbers;
mod hsinchu_city_stops;
mod kaohsiung_stops;
mod keelung_stops;
mod refresh;
mod registry;
mod stop_updates;
mod taichung_stops;
mod tainan_clothing;
mod taoyuan_stops;
mod yilan_stops;

use anyhow::{bail, ensure, Context, Result};
use registry::Registry;
use serde_json::Value;
use std::{collections::BTreeMap, env, fs, path::Path};
use trash_core::{rules::RuleFile, Item, SearchIndex, ZhuyinConfig};

fn main() -> Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let usage = "trash-data catalog | build-catalog | apply-locations SOURCE | validate [GUIDE_BINDINGS_OUTPUT] | build-index [OUTPUT] | validate-city-items INDEX CATALOG | refresh (--weekly | --source SNAPSHOT_ID) [--report PATH]";
    if args.is_empty() || args == ["--help"] || args == ["-h"] {
        println!("{usage}");
        return Ok(());
    }
    let reg = Registry::load(Path::new("data/sources.toml"))?;
    let snapshots = Path::new("data/snapshots");
    match args[0].as_str() {
        "catalog" | "build-catalog" if args.len() == 1 => {
            refresh::write_catalog(&reg, snapshots)?;
            println!("Updated the catalogue from the local snapshots.");
        }
        "apply-locations" if args.len() == 2 => {
            refresh::apply_locations(&reg, snapshots, &args[1])?;
        }
        "validate" if args.len() <= 2 => {
            let tags = authored::TagCatalog::load()?;
            let index = authored::index(&tags)?;
            let bindings = authored::validate_rules(&reg, &index, &tags)?;
            let catalog = refresh::complete_catalog(&reg, snapshots)?;
            let stored: Value = serde_json::from_slice(
                &fs::read(snapshots.join("catalog.json")).context("missing snapshot catalog")?,
            )?;
            ensure!(
                stored == catalog,
                "snapshot catalog does not match source snapshots"
            );
            if let Some(output) = args.get(1) {
                refresh::write(Path::new(output), &serde_json::to_vec(&bindings)?)?;
            }
            println!(
                "Validated {} sources, {} snapshots and {} dictionary entries with local rules.",
                reg.source.len(),
                catalog["sources"].as_array().unwrap().len(),
                index.items().len()
            );
        }
        "build-index" if args.len() <= 2 => {
            let path = Path::new(
                args.get(1)
                    .map(String::as_str)
                    .unwrap_or("data/search-index.json"),
            );
            let index = authored::index(&authored::TagCatalog::load()?)?;
            let mut bytes = serde_json::to_vec(&index)?;
            bytes.push(b'\n');
            refresh::write(path, &bytes)?;
            println!("Built {} items at {}", index.items().len(), path.display());
        }
        "validate-city-items" if args.len() >= 3 => {
            for path in &args[2..] {
                validate_city_items(Path::new(&args[1]), Path::new(path))?;
            }
        }
        "refresh" => {
            let (id, tail, default_report) = match &args[1..] {
                [flag, tail @ ..] if flag == "--weekly" => {
                    (None, tail, "target/weekly-report.json")
                }
                [flag, id, tail @ ..] if flag == "--source" => {
                    ensure!(
                        reg.source
                            .iter()
                            .any(|s| &s.id == id && s.weekly == "snapshot" && reg.eligible(s)),
                        "expected a registered, enabled snapshot source"
                    );
                    (Some(id.as_str()), tail, "target/source-report.json")
                }
                _ => bail!("{usage}"),
            };
            let report = match tail {
                [] => Path::new(default_report),
                [flag, path] if flag == "--report" => Path::new(path),
                _ => bail!("{usage}"),
            };
            refresh::run(&reg, snapshots, report, id)?
        }
        _ => bail!("{usage}"),
    }
    Ok(())
}

/// Use the same schema and search validation as the resident's offline WASM dictionary.
fn validate_city_items(index_path: &Path, catalog_path: &Path) -> Result<()> {
    #[derive(serde::Deserialize)]
    struct Base {
        items: Vec<Item>,
        zhuyin: ZhuyinConfig,
    }
    #[derive(serde::Deserialize)]
    struct Catalog {
        area: String,
        items: Vec<Item>,
        rules: Vec<trash_core::rules::Rule>,
        reviewed: trash_core::rules::LocalDate,
    }
    let base: Base = serde_json::from_slice(&fs::read(index_path)?)?;
    let catalog: Catalog = serde_json::from_slice(&fs::read(catalog_path)?)?;
    let mut items: BTreeMap<_, _> = base.items.into_iter().map(|i| (i.id.clone(), i)).collect();
    for item in catalog.items {
        items.insert(item.id.clone(), item);
    }
    let index =
        SearchIndex::new(items.into_values().collect(), base.zhuyin).map_err(anyhow::Error::msg)?;
    let file = RuleFile {
        schema_version: 1,
        area: catalog.area,
        reviewed: catalog.reviewed,
        covers_subareas: true,
        rule: catalog.rules,
    };
    file.validate().map_err(anyhow::Error::msg)?;
    for rule in &file.rule {
        ensure!(
            index.item(&rule.item).is_some(),
            "Unknown municipal item {}",
            rule.item
        );
    }
    Ok(())
}
