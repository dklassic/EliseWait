mod adapters;
mod authored;
mod clothing_bins;
mod guide_items;
mod keelung_stops;
mod refresh;
mod registry;
mod stop_updates;
mod yilan_stops;

use anyhow::{bail, ensure, Context, Result};
use registry::Registry;
use serde_json::Value;
use std::{env, fs, path::Path};

fn checked_catalog(reg: &Registry, dir: &Path) -> Result<Value> {
    let catalog = refresh::catalog(reg, dir)?;
    let expected = reg
        .source
        .iter()
        .filter(|s| reg.publishes_snapshot(s))
        .count();
    ensure!(
        catalog["sources"].as_array().unwrap().len() == expected,
        "one or more approved source snapshots missing"
    );
    Ok(catalog)
}

fn main() -> Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let usage = "trash-data validate [GUIDE_BINDINGS_OUTPUT] | build-index [OUTPUT] | build-catalog | refresh --weekly [--report PATH]";
    if args.is_empty() || args == ["--help"] || args == ["-h"] {
        println!("{usage}");
        return Ok(());
    }
    let reg = Registry::load(Path::new("data/sources.toml"))?;
    let snapshots = Path::new("data/snapshots");
    match args[0].as_str() {
        "validate" if args.len() <= 2 => {
            let tags = authored::TagCatalog::load()?;
            let index = authored::index(&tags)?;
            let bindings = authored::validate_rules(&reg, &index, &tags)?;
            let catalog = checked_catalog(&reg, snapshots)?;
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
        "build-catalog" if args.len() == 1 => {
            let catalog = checked_catalog(&reg, snapshots)?;
            refresh::write(
                &snapshots.join("catalog.json"),
                &refresh::json_bytes(&catalog)?,
            )?;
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
        "refresh" if args.get(1).is_some_and(|a| a == "--weekly") => {
            let report = match &args[2..] {
                [] => Path::new("target/weekly-report.json"),
                [flag, path] if flag == "--report" => Path::new(path),
                _ => bail!("{usage}"),
            };
            refresh::run(&reg, snapshots, report)?
        }
        _ => bail!("{usage}"),
    }
    Ok(())
}
