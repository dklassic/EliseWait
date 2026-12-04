use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::Path,
};

#[derive(Clone, Deserialize, Serialize)]
pub struct Area {
    pub id: String,
    pub name_zh: String,
    #[serde(default)]
    schedule: bool,
    #[serde(default)]
    bins: bool,
    schedule_source: Option<String>,
    bins_source: Option<String>,
    clothing_bins_source: Option<String>,
    facilities_source: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Metadata {
    pub areas: Vec<Area>,
    pub calendars: BTreeMap<String, Value>,
    #[serde(default)]
    pub sources: Value,
}

#[derive(Deserialize)]
struct Snapshot {
    schema_version: u32,
    source_id: String,
    area: String,
    records: Vec<Value>,
}
#[derive(Deserialize)]
struct Areas {
    area: Vec<Area>,
}

pub struct Dataset {
    pub meta: Metadata,
    pub stops: Vec<Value>,
    pub facilities: Vec<Value>,
}

fn read_json(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(
        &fs::read(path).with_context(|| path.display().to_string())?,
    )?)
}

fn metadata(dir: &Path) -> Result<Metadata> {
    let data = dir
        .parent()
        .context("snapshot directory must have a parent")?;
    let sources = read_json(&dir.join("catalog.json"))?;
    let bundled = data.join("guide.json");
    let mut meta = if bundled.is_file() {
        serde_json::from_value(read_json(&bundled)?)?
    } else {
        let mut areas: Areas = toml::from_str(&fs::read_to_string(data.join("areas.toml"))?)?;
        let published = sources["sources"]
            .as_array()
            .context("missing source catalogue")?;
        // Authored areas keep their source ID after the publisher withdraws an inventory.
        for area in &mut areas.area {
            if area
                .clothing_bins_source
                .as_ref()
                .is_some_and(|id| !published.iter().any(|source| source["id"] == *id))
            {
                area.clothing_bins_source = None;
            }
        }
        let mut calendars = BTreeMap::new();
        for entry in fs::read_dir(data.join("calendars"))? {
            let path = entry?.path();
            if path.extension().and_then(|s| s.to_str()) != Some("toml") {
                continue;
            }
            let calendar: toml::Value = toml::from_str(&fs::read_to_string(path)?)?;
            let id = calendar
                .get("area")
                .and_then(toml::Value::as_str)
                .context("missing calendar area")?;
            calendars.insert(id.to_owned(), serde_json::to_value(calendar)?);
        }
        Metadata {
            areas: areas.area,
            calendars,
            sources: Value::Null,
        }
    };
    meta.sources = sources;
    Ok(meta)
}

fn records(dir: &Path, meta: &Metadata, area: &Area, source: &str) -> Result<Vec<Value>> {
    if source.is_empty()
        || !source
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        bail!("invalid snapshot source ID: {source}");
    }
    let listed = meta.sources["sources"]
        .as_array()
        .context("missing source catalogue")?
        .iter()
        .find(|s| s["id"] == source)
        .context("snapshot absent from catalogue")?;
    let snapshot: Snapshot =
        serde_json::from_value(read_json(&dir.join(format!("{source}.json")))?)?;
    if snapshot.schema_version != 1
        || snapshot.source_id != source
        || snapshot.area != area.name_zh
        || listed["count"].as_u64() != Some(snapshot.records.len() as u64)
    {
        bail!("inconsistent snapshot for {source}");
    }
    let mut rows = snapshot.records;
    let mut ids = HashSet::new();
    for row in &mut rows {
        let id = row["id"].as_str().context("missing record ID")?;
        if !ids.insert(id.to_owned()) {
            bail!("duplicate record ID in {source}");
        }
        row["source_id"] = json!(source);
        row["area"] = json!(&area.id);
    }
    Ok(rows)
}

fn add_calendar_days(stops: &mut [Value], calendar: &Value) {
    if calendar["route_dependent"] == true
        || calendar["partial_week"] == true
        || calendar["district"].is_array()
    {
        return;
    }
    let (Some(streams), Some(days)) = (
        calendar["streams"].as_array(),
        calendar["weekdays"].as_array(),
    ) else {
        return;
    };
    let services = calendar["weekday_service"].as_array();
    let mut stream_days = BTreeMap::<&str, Vec<&Value>>::new();
    for day in days {
        let service = services.and_then(|entries| {
            entries.iter().find(|entry| {
                entry["days"]
                    .as_array()
                    .is_some_and(|weekdays| weekdays.contains(day))
            })
        });
        let Some(active_streams) =
            service.map_or(Some(streams), |entry| entry["streams"].as_array())
        else {
            return;
        };
        for stream in active_streams.iter().filter_map(Value::as_str) {
            stream_days.entry(stream).or_default().push(day);
        }
    }
    let weekdays = json!(stream_days);
    for row in stops.iter_mut().filter(|r| r["days"].is_null()) {
        row["days"] = weekdays.clone();
        row["days_basis"] = json!("city-calendar");
        row["days_source_url"] = calendar["source_url"].clone();
    }
}

pub fn load(dir: &Path) -> Result<Dataset> {
    let meta = metadata(dir)?;
    let mut stops = Vec::new();
    let mut facilities = Vec::new();
    for area in &meta.areas {
        if area.schedule != area.schedule_source.is_some()
            || area.bins != area.bins_source.is_some()
        {
            bail!(
                "the snapshot source and coverage flag disagree for {}",
                area.id
            );
        }
        if let Some(source) = &area.schedule_source {
            let mut rows = records(dir, &meta, area, source)?;
            if rows
                .iter()
                .any(|r| !r["route_id"].is_string() || !r["sequence"].is_u64())
            {
                bail!("invalid stop in {source}");
            }
            if let Some(calendar) = meta.calendars.get(&area.id) {
                add_calendar_days(&mut rows, calendar);
            }
            stops.extend(rows);
        }
        for source in [
            &area.bins_source,
            &area.clothing_bins_source,
            &area.facilities_source,
        ]
        .into_iter()
        .flatten()
        {
            let rows = records(dir, &meta, area, source)?;
            if rows.iter().any(|r| !r["kind"].is_string()) {
                bail!("invalid facility in {source}");
            }
            facilities.extend(rows);
        }
    }
    Ok(Dataset {
        meta,
        stops,
        facilities,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authored_areas_only_load_published_clothing_inventories() -> Result<()> {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos();
        let data = std::env::temp_dir().join(format!("trash-api-{}-{unique}", std::process::id()));
        let dir = data.join("snapshots");
        fs::create_dir_all(&dir)?;
        fs::create_dir(data.join("calendars"))?;
        fs::write(
            data.join("areas.toml"),
            r#"[[area]]
id = "test"
name_zh = "測試市"
clothing_bins_source = "test-clothing-bins"
"#,
        )?;
        let path = dir.join("test-clothing-bins.json");
        fs::write(&path, b"retired file")?;
        let catalog = dir.join("catalog.json");
        fs::write(&catalog, r#"{"sources":[]}"#)?;
        let retired = load(&dir)?;
        assert!(retired.facilities.is_empty());
        assert!(retired.meta.areas[0].clothing_bins_source.is_none());

        fs::write(
            &catalog,
            r#"{"sources":[{"id":"test-clothing-bins","count":1}]}"#,
        )?;
        assert!(load(&dir).is_err());
        fs::remove_file(&path)?;
        assert!(load(&dir).is_err());
        fs::write(
            path,
            r#"{"schema_version":1,"source_id":"test-clothing-bins","area":"測試市","records":[{"id":"one","kind":"clothing_bin"}]}"#,
        )?;
        let published = load(&dir)?;
        assert_eq!(published.facilities.len(), 1);
        assert_eq!(published.facilities[0]["source_id"], "test-clothing-bins");
        fs::remove_dir_all(data)?;
        Ok(())
    }

    #[test]
    fn enriches_only_uniform_calendars_and_respects_stream_overrides() {
        let mut calendar = json!({
            "weekdays": [1, 5, 7],
            "streams": ["garbage", "recycling"],
            "weekday_service": [{"days": [7], "streams": ["garbage", "food"]}],
            "source_url": "https://example.org/timetable",
            "route_dependent": true
        });
        let published = json!({"days": {"garbage": [5]}, "days_basis": "stop"});
        let mut rows = [json!({}), published.clone()];
        add_calendar_days(&mut rows, &calendar);
        assert_eq!(rows, [json!({}), published.clone()]);

        calendar["route_dependent"] = json!(false);
        add_calendar_days(&mut rows, &calendar);
        assert_eq!(
            rows[0]["days"],
            json!({"garbage": [1, 5, 7], "food": [7], "recycling": [1, 5]})
        );
        assert_eq!(rows[0]["days_basis"], "city-calendar");
        assert_eq!(rows[1], published);
    }
}
