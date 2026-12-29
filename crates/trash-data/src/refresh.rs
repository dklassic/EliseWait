use crate::{
    adapters::{finish, hash, normalize, Import},
    registry::{allowed_resource, https, Registry, Source},
};
use anyhow::{bail, ensure, Context, Result};
use chrono::{Datelike, FixedOffset, Utc};
use fs2::FileExt;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::Path,
    time::Duration,
};

pub fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    if fs::read(path).ok().as_deref() == Some(bytes) {
        return Ok(());
    }
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.as_file()
            .set_permissions(fs::Permissions::from_mode(0o644))?;
    }
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}
pub fn json_bytes(data: &Value) -> Result<Vec<u8>> {
    let mut b = serde_json::to_vec_pretty(data)?;
    b.push(b'\n');
    Ok(b)
}

// One record per line keeps a 26,000-stop data update readable in a pull request.
fn snapshot_bytes(meta: &Value, records: &[Value]) -> Result<Vec<u8>> {
    let mut out = serde_json::to_vec_pretty(meta)?;
    out.truncate(out.len() - 2);
    out.extend_from_slice(b",\n  \"records\": [\n");
    for (i, record) in records.iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(b",\n");
        }
        out.extend_from_slice(b"    ");
        serde_json::to_writer(&mut out, record)?;
    }
    out.extend_from_slice(b"\n  ]\n}\n");
    Ok(out)
}
fn index_records(records: &[Value]) -> Result<BTreeMap<&str, &Value>> {
    let mut map = BTreeMap::new();
    for record in records {
        let id = record["id"].as_str().context("record has no id")?;
        ensure!(
            !id.is_empty() && map.insert(id, record).is_none(),
            "duplicate record ID {id}"
        );
    }
    Ok(map)
}
fn snapshot_meta(reg: &Registry, s: &Source) -> Value {
    let reuse = &reg.reuse[&s.reuse];
    json!({"schema_version":1,"adapter_version":1,"source_id":s.id,"area":s.area,"publisher":s.publisher,
        "title":s.title,"catalog":s.catalog,"license":reuse.license,"license_url":reuse.terms,
        "attribution":reuse.attribution})
}
fn boundary_area(s: &Source) -> Result<Option<&str>> {
    Ok(match s.adapter.as_str() {
        "reviewed_clothing_bins" | "taipei_clothing_bins" | "tainan_clothing_bins" => Some(
            s.id.strip_suffix("-clothing-bins")
                .context("invalid clothing inventory ID")?,
        ),
        "kaohsiung_district_schedules" => Some("kaohsiung"),
        "hsinchu_city_schedule" => Some("hsinchu-city"),
        "ministry_reviewed_schedule" if s.id == "chiayi-city-reviewed-stop-schedule" => {
            Some("chiayi-city")
        }
        "ministry_reviewed_schedule" if s.id == "taoyuan-reviewed-stop-schedule" => Some("taoyuan"),
        "taichung_schedule" => Some("taichung"),
        _ => None,
    })
}
fn stop_corrections(adapter: &str) -> Option<&'static Path> {
    match adapter {
        "tainan_schedule" => Some(Path::new("data/stop-corrections/tainan.toml")),
        "keelung_schedule" => Some(Path::new("data/stop-corrections/keelung.toml")),
        "yilan_schedule" => Some(Path::new("data/stop-corrections/yilan.toml")),
        "kaohsiung_district_schedules" => Some(Path::new("data/stop-corrections/kaohsiung.toml")),
        _ => None,
    }
}
fn has_house_numbers(s: &Source) -> bool {
    matches!(
        s.adapter.as_str(),
        "taichung_schedule" | "hsinchu_city_schedule"
    ) || matches!(
        s.id.as_str(),
        "chiayi-city-reviewed-stop-schedule"
            | "kinmen-reviewed-stop-schedule"
            | "pingtung-reviewed-stop-schedule"
            | "miaoli-reviewed-stop-schedule"
    )
}

fn locate(s: &Source, rows: &mut [Value]) -> Result<()> {
    match s.adapter.as_str() {
        "taichung_schedule" => crate::taichung_stops::apply_house_numbers(rows),
        "hsinchu_city_schedule" => crate::hsinchu_city_stops::apply_published_visits(rows),
        "ministry_reviewed_schedule" if s.id == "chiayi-city-reviewed-stop-schedule" => {
            crate::house_numbers::apply_chiayi(rows)
        }
        "ministry_reviewed_schedule" if s.id == "pingtung-reviewed-stop-schedule" => {
            crate::house_numbers::apply_in_published_districts(rows, crate::house_numbers::PINGTUNG)
        }
        "ministry_reviewed_schedule" if s.id == "miaoli-reviewed-stop-schedule" => {
            crate::house_numbers::apply_in_published_districts(rows, crate::house_numbers::MIAOLI)
        }
        "ministry_reviewed_schedule" if s.id == "kinmen-reviewed-stop-schedule" => {
            crate::house_numbers::apply_in_published_districts(rows, crate::house_numbers::KINMEN)
        }
        _ => bail!("source has no house-number register: {}", s.id),
    }
}

/// Recompute address references without refreshing the independent timetable or its import date.
pub fn apply_locations(reg: &Registry, dir: &Path, id: &str) -> Result<()> {
    let _guard = refresh_lock()?;
    let s = reg
        .source
        .iter()
        .find(|s| s.id == id && reg.publishes_snapshot(s) && has_house_numbers(s))
        .context("source has no published house-number register")?;
    let path = dir.join(format!("{id}.json"));
    let mut snap: Value = serde_json::from_slice(&fs::read(&path)?)?;
    let rows = snap["records"].as_array_mut().context("missing records")?;
    let old = rows.clone();
    locate(s, rows)?;
    let changed = old != *rows;
    validate_snapshot(reg, s, &snap)?;
    if changed {
        let records = snap.as_object_mut().unwrap().remove("records").unwrap();
        write(&path, &snapshot_bytes(&snap, records.as_array().unwrap())?)?;
    }
    Ok(())
}

pub fn validate_snapshot(reg: &Registry, s: &Source, snap: &Value) -> Result<()> {
    let expected = snapshot_meta(reg, s);
    for (key, val) in expected.as_object().unwrap() {
        ensure!(
            snap.get(key) == Some(val),
            "{}: source metadata changed ({key}); refresh required",
            s.id
        );
    }
    let rows = snap["records"]
        .as_array()
        .context("snapshot is missing records")?;
    ensure!(
        !rows.is_empty() || s.adapter == "tainan_clothing_bins",
        "empty static snapshot"
    );
    index_records(rows)?;
    if matches!(
        s.adapter.as_str(),
        "reviewed_clothing_bins" | "tainan_clothing_bins"
    ) {
        ensure!(
            crate::district_points::bilingual(&snap["coverage"]),
            "missing bilingual inventory scope"
        );
        let citations = snap["source_urls"]
            .as_array()
            .context("missing clothing-bin sources")?;
        ensure!(!citations.is_empty(), "no clothing-bin evidence");
        for citation in citations {
            let url = citation["url"]
                .as_str()
                .context("missing clothing-bin evidence URL")?;
            https(url.split('#').next().unwrap_or(url))?;
            ensure!(
                citation["title"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty()),
                "missing clothing-bin evidence title"
            );
        }
    }
    if s.adapter == "tainan_clothing_bins" {
        crate::tainan_clothing::validate(snap, rows)?;
    }
    if let Some(area) = boundary_area(s)? {
        ensure!(
            crate::district_points::district_mismatches(area, rows)?.is_empty(),
            "coordinates disagree with their published district"
        );
    }
    if has_house_numbers(s) {
        let mut located = rows.clone();
        locate(s, &mut located)?;
        ensure!(
            located == *rows,
            "{}: house-number index changed; refresh the snapshot",
            s.id
        );
    }
    if let Some(path) = stop_corrections(&s.adapter) {
        let mut verified = rows.clone();
        crate::stop_updates::apply(&mut verified, path)?;
        ensure!(
            verified == *rows,
            "Stop timetable evidence changed; refresh the snapshot"
        );
    }
    for row in rows {
        crate::adapters::validate_record(&s.adapter, row)?;
    }
    ensure!(
        snap["release_year"].as_i64().is_some() && snap["retrieved_at"].as_str().is_some(),
        "missing snapshot provenance"
    );
    let parts = snap["resources"]
        .as_object()
        .context("missing resource provenance")?;
    ensure!(parts.len() == s.resources.len(), "resource count changed");
    if s.adapter == "kaohsiung_district_schedules" {
        crate::kaohsiung_stops::validate_members(&s.resources, parts, rows)?;
        crate::kaohsiung_stops::validate_townships(snap, rows)?;
    }
    if s.weekly == "manual_snapshot" {
        let taoyuan = s.id == "taoyuan-reviewed-stop-schedule";
        if taoyuan {
            crate::taoyuan_stops::validate(rows)?;
        }
        let mut visits = BTreeSet::new();
        let mut counts = BTreeMap::new();
        for row in rows {
            let route = row["route_id"]
                .as_str()
                .context("missing Ministry route ID")?;
            let sequence = row["sequence"]
                .as_u64()
                .context("missing Ministry stop sequence")?;
            let url = s
                .resources
                .get(route)
                .context("unregistered Ministry route ID")?;
            let window = row.get("window_part").map(|v| v.as_str().unwrap_or(""));
            if let Some(part) = window {
                ensure!(
                    s.id == "chiayi-city-reviewed-stop-schedule"
                        && !part.is_empty()
                        && row["id"]
                            .as_str()
                            .is_some_and(|id| id.ends_with(&format!("-{part}")))
                        && row["window_source_url"]
                            == "https://epb.chiayi.gov.tw/News_Content.aspx?n=4116&s=954686",
                    "unidentified municipal window on {route} #{sequence}"
                );
            }
            ensure!(
                row["source_url"].as_str() == Some(url) && visits.insert((route, sequence, window)),
                "incorrect source page or duplicate sequence for Ministry route {route}"
            );
            ensure!(
                taoyuan || has_house_numbers(s) || (row["lat"].is_null() && row["lon"].is_null()),
                "coordinates on a reviewed stop require a verified location register"
            );
            if let Some(end) = row.get("end_time") {
                crate::adapters::time(end.as_str().context("invalid end time")?)?;
            }
            *counts.entry(route).or_insert(0_u64) += 1;
        }
        for route in s.resources.keys() {
            let count = counts
                .get(route.as_str())
                .context("registered Ministry route has no reviewed stops")?;
            ensure!(
                parts.get(route).and_then(|p| p["count"].as_u64()) == Some(*count),
                "incorrect resource row count on Ministry route {route}"
            );
        }
    }
    for (k, url) in &s.resources {
        ensure!(
            parts.get(k).and_then(|p| p["url"].as_str()) == Some(url)
                && parts
                    .get(k)
                    .and_then(|p| p["sha256"].as_str())
                    .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())),
            "invalid resource provenance on {}",
            s.id
        );
    }
    Ok(())
}
pub fn catalog(reg: &Registry, dir: &Path) -> Result<Value> {
    let mut items = vec![];
    for s in &reg.source {
        if !reg.publishes_snapshot(s) {
            continue;
        }
        let path = format!("{}.json", s.id);
        let full = dir.join(&path);
        if !full.exists() {
            continue;
        }
        let snap: Value = serde_json::from_slice(&fs::read(&full)?)?;
        validate_snapshot(reg, s, &snap)?;
        let mut meta = snapshot_meta(reg, s);
        meta["id"] = s.id.clone().into();
        meta["path"] = path.into();
        meta["count"] = snap["records"].as_array().unwrap().len().into();
        meta["release_year"] = snap["release_year"].clone();
        meta["retrieved_at"] = snap["retrieved_at"].clone();
        items.push(meta);
    }
    items.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    Ok(json!({"schema_version":1,"sources":items}))
}

const MAX_BYTES: u64 = 32 * 1024 * 1024;
struct Download {
    transport: Option<Value>,
    received_at: Option<String>,
    bytes: Option<Vec<u8>>,
    etag: Option<String>,
    modified: Option<String>,
}
fn download(
    agent: &ureq::Agent,
    url: &str,
    previous: &Value,
    timeout: Duration,
) -> Result<Download> {
    let mut req = agent
        .get(url)
        .config()
        .timeout_global(Some(timeout))
        .build();
    if let Some(tag) = previous.get("etag").and_then(Value::as_str) {
        req = req.header("If-None-Match", tag);
    }
    if let Some(stamp) = previous.get("last_modified").and_then(Value::as_str) {
        req = req.header("If-Modified-Since", stamp);
    }
    let mut response = req.call().context("HTTP download failed")?;
    let status = response.status().as_u16();
    if status == 304 {
        ensure!(
            previous["sha256"].as_str().is_some(),
            "unexpected 304 without previous data"
        );
        return Ok(Download {
            transport: None,
            received_at: None,
            bytes: None,
            etag: None,
            modified: None,
        });
    }
    ensure!(
        status == 200,
        "HTTP {status} for {url} (Retry-After: {})",
        response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("unspecified")
    );
    let header = |key: &str| {
        response
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
    };
    ensure!(
        !header("content-type")
            .unwrap_or_default()
            .to_lowercase()
            .contains("text/html"),
        "expected data, received HTML"
    );
    let etag = header("etag");
    let modified = header("last-modified");
    let bytes = response
        .body_mut()
        .with_config()
        .limit(MAX_BYTES)
        .read_to_vec()?;
    Ok(Download {
        transport: None,
        received_at: Some(Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)),
        bytes: Some(bytes),
        etag,
        modified,
    })
}

// Taichung's citywide timetable can take longer than the normal deadline on hosted runners.
fn timed_download(
    taichung_schedule: bool,
    mut get: impl FnMut(Duration) -> Result<Download>,
) -> Result<Download> {
    match get(Duration::from_secs(45)) {
        Err(error)
            if taichung_schedule
                && matches!(
                    error.downcast_ref::<ureq::Error>(),
                    Some(ureq::Error::Timeout(_))
                ) =>
        {
            get(Duration::from_secs(90)).context("Taichung timetable retry after a timeout")
        }
        result => result,
    }
}

// Use the city publisher by default. One unreachable Kaohsiung host covers all 36
// district files. The national quality check still runs independently per file.
fn municipal_download(
    url: &str,
    targets: &BTreeMap<&str, &str>,
    kaohsiung_unreachable: &std::cell::Cell<bool>,
    direct: impl FnOnce() -> Result<Download>,
    alternate: impl FnOnce(&str, &str) -> Result<Download>,
) -> Result<Download> {
    let Some(dataset) = targets.get(url) else {
        return direct();
    };
    let kaohsiung = *dataset != "7003";
    if !kaohsiung || !kaohsiung_unreachable.get() {
        match direct() {
            Err(error)
                if matches!(
                    error.downcast_ref::<ureq::Error>(),
                    Some(
                        ureq::Error::Timeout(_)
                            | ureq::Error::Io(_)
                            | ureq::Error::HostNotFound
                            | ureq::Error::ConnectionFailed
                    )
                ) =>
            {
                if kaohsiung {
                    kaohsiung_unreachable.set(true);
                }
            }
            other => return other,
        }
    }
    alternate(dataset, url)
}

fn validate_mirror_revision(previous: &Value, part: &str, checked: &str) -> Result<()> {
    let taiwan = |value: &str| chrono::DateTime::parse_from_rfc3339(&format!("{value}+08:00"));
    let checked = taiwan(checked)?;
    let prior = &previous["resources"][part]["transport"]["quality_checked"];
    let accepted = if let Some(earlier) = prior.as_str() {
        Some(taiwan(earlier)?)
    } else {
        previous["retrieved_at"]
            .as_str()
            .map(chrono::DateTime::parse_from_rfc3339)
            .transpose()?
    };
    ensure!(
        accepted.is_none_or(|at| checked >= at),
        "National CSV for {part} predates the last accepted timetable"
    );
    Ok(())
}

fn published_csv(dataset: &str, primary: &str) -> Result<Download> {
    let temp = tempfile::NamedTempFile::new()?;
    let result = std::process::Command::new("python3")
        .args(["scripts/weekly_municipal_csv.py", dataset, primary])
        .arg(temp.path())
        .output()?;
    ensure!(
        result.status.success(),
        "Official alternate for {dataset}: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    let transport = serde_json::from_slice(&result.stdout)?;
    Ok(Download {
        transport: Some(transport),
        received_at: None,
        bytes: Some(fs::read(temp.path())?),
        etag: None,
        modified: None,
    })
}

fn boundary_release(metadata: &[u8], pinned: &str, expected_date: &str) -> Result<Value> {
    let document: Value =
        serde_json::from_slice(metadata).context("invalid NLSC catalogue response")?;
    let entry = &document["result"];
    ensure!(
        document["success"] == true && entry["datasetId"] == 7441,
        "expected NLSC dataset 7441"
    );
    let resources = entry["distribution"]
        .as_array()
        .context("missing NLSC distributions")?;
    let mut shapefiles = resources.iter().filter(|r| {
        r["resourceFormat"]
            .as_str()
            .is_some_and(|fmt| fmt.eq_ignore_ascii_case("shp"))
    });
    let published = match (shapefiles.next(), shapefiles.next()) {
        (Some(file), None) => file["resourceDownloadUrl"].as_str(),
        _ => None,
    };
    let matches = published.map(https).transpose()? == Some(https(pinned)?);
    let revised = entry["modifiedDate"]
        .as_str()
        .and_then(|date| date.split_whitespace().next());
    if !matches || entry["license"] != "1" || revised != Some(expected_date) {
        return Ok(
            json!({"status":"review_required","expected_resource":pinned,
            "published_resource":published,"license":entry["license"],"revised":revised,
            "action":"Review the boundary release and reuse terms in data/location/source.toml, then regenerate the browser lookup."}),
        );
    }
    Ok(json!({"status":"unchanged","resource":pinned}))
}

fn live_health(adapter: &str, bytes: &[u8], stamp: &str, interval: u64) -> Result<Value> {
    // Use the same JSON decoders as the resident preview. Only aggregate health leaves the process.
    if adapter != "new_taipei_positions" {
        use std::io::Seek;
        let mut file = tempfile::tempfile()?;
        file.write_all(bytes)?;
        file.rewind()?;
        let script = if cfg!(test) {
            "src/check-live-feed.mjs"
        } else {
            "crates/trash-data/src/check-live-feed.mjs"
        };
        let output = std::process::Command::new("node")
            .args([script, adapter, stamp, &interval.to_string()])
            .stdin(file)
            .output()?;
        ensure!(
            output.status.success(),
            "live feed validation: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
        return serde_json::from_slice(&output.stdout).context("invalid live diagnostics");
    }
    let mut rows = Import::default();
    normalize(adapter, "observations", bytes, &mut rows)?;
    let now = chrono::DateTime::parse_from_rfc3339(stamp)?;
    let tz = FixedOffset::east_opt(8 * 3600).unwrap();
    let times: Vec<_> = rows
        .observation_times
        .iter()
        .filter_map(|t| t.and_local_timezone(tz).single())
        .collect();
    let max_age = i64::try_from(interval)?.saturating_mul(2);
    let fresh = times
        .iter()
        .filter(|time| {
            let age = now.signed_duration_since(**time).num_seconds();
            (-60..=max_age).contains(&age)
        })
        .count();
    Ok(
        json!({"status": if times.is_empty() {"valid_empty"} else if fresh == 0 {"no_fresh_observations"} else {"reporting"},
        "count": times.len(), "fresh": fresh, "newest_observation": times.iter().max().map(|t| t.to_rfc3339())}),
    )
}

// A successful download can still invalidate reviewed service or a resident's saved stop.
// Only hold the affected weekly source. A targeted refresh remains available for reconciliation.
fn schedule_review(
    adapter: &str,
    old: &BTreeMap<&str, &Value>,
    new: &BTreeMap<&str, &Value>,
) -> Option<String> {
    match adapter {
        "hsinchu_city_schedule" => {
            let unmatched = new
                .values()
                .filter(|row| !row["timetable_source_url"].is_string())
                .count();
            if unmatched > 0 || (!old.is_empty() && old.keys().ne(new.keys())) {
                return Some(format!(
                    "Hsinchu visit IDs or windows changed ({unmatched} without a timetable match). Reconcile the reviewed EPB export before replacing the snapshot."
                ));
            }
        }
        "new_taipei_schedule" => {
            // Publisher IDs are route + rank. An insertion can reassign every later rank.
            let reused = new
                .iter()
                .filter(|(id, row)| {
                    old.get(*id).is_some_and(|prev| {
                        prev["addr"] != row["addr"] || prev["district"] != row["district"]
                    })
                })
                .count();
            if reused > 0 {
                return Some(format!(
                    "{reused} New Taipei stop IDs now have a different address or district. Review saved stops and recurring reminders before replacing the snapshot."
                ));
            }
        }
        _ => {}
    }
    None
}

fn import(
    reg: &Registry,
    s: &Source,
    dir: &Path,
    fetch: &impl Fn(&str, &Value) -> Result<Download>,
    stamp: &str,
    weekly: bool,
) -> Result<Value> {
    if !reg.eligible(s) {
        return Ok(
            json!({"status":"skipped","access":reg.access[&s.access].automated,"weekly":s.weekly}),
        );
    }
    if s.weekly == "release_check" {
        let endpoint = &s.resources["metadata"];
        allowed_resource(endpoint, &reg.access[&s.access])?;
        let release_path = dir
            .parent()
            .context("missing data directory")?
            .join("location/source.toml");
        let release: toml::Value = toml::from_str(&fs::read_to_string(release_path)?)?;
        let pinned = release
            .get("resource")
            .and_then(toml::Value::as_str)
            .context("missing pinned boundary resource")?;
        let updated = release
            .get("publisher_updated")
            .and_then(toml::Value::as_datetime)
            .and_then(|value| value.date)
            .context("missing pinned boundary catalogue date")?;
        let response = fetch(endpoint, &Value::Null)?;
        return boundary_release(
            &response.bytes.context("expected catalogue metadata")?,
            pinned,
            &updated.to_string(),
        );
    }
    if s.weekly == "health_check" {
        let feed = s
            .browser_live
            .as_ref()
            .context("missing live feed policy")?;
        let url = &s.resources[&feed.resource];
        allowed_resource(url, &reg.access[&s.access])?;
        let response = fetch(url, &Value::Null)?;
        let bytes = response.bytes.context("expected a live response")?;
        let checked = response.received_at.as_deref().unwrap_or(stamp);
        let mut report = live_health(
            &s.adapter,
            &bytes,
            checked,
            feed.min_interval_seconds.context("missing feed interval")?,
        )?;
        report["checked_at"] = checked.into();
        return Ok(report);
    }
    let path = dir.join(format!("{}.json", s.id));
    let previous: Value = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).context("invalid prior snapshot")?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Value::Null,
        Err(e) => return Err(e.into()),
    };
    let original = previous["records"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let mut metas = BTreeMap::new();
    let mut out = Import::default();
    for (name, url) in &s.resources {
        allowed_resource(url, &reg.access[&s.access])?;
        let prior = &previous["resources"][name];
        // Read the original coordinates again after local boundary updates,
        // including points previously retained only as searchable addresses.
        let use_prior = (s.adapter == "taichung_schedule" || boundary_area(s)?.is_none())
            && prior["url"].as_str() == Some(url)
            && previous["adapter_version"] == 1;
        let dl = fetch(url, if use_prior { prior } else { &Value::Null })?;
        if let Some(bytes) = dl.bytes {
            let before = out.records.len();
            let missing_before = out.missing_coordinates;
            if s.adapter == "tainan_clothing_bins" {
                let day = crate::tainan_clothing::taiwan_date(stamp)?;
                out.records = crate::tainan_clothing::placements(&bytes, day, original)?;
            } else {
                normalize(&s.adapter, name, &bytes, &mut out)?;
            }
            let n = out.records.len() - before;
            if s.weekly == "snapshot" && s.adapter != "tainan_clothing_bins" {
                ensure!(n > 0, "empty static resource {name}");
                ensure!(
                    s.adapter == "kaohsiung_district_schedules"
                        || out.missing_coordinates - missing_before <= 1.max(n / 10),
                    "abnormal loss of usable coordinates in {name}"
                );
                if let Some(old) = prior["count"].as_u64() {
                    ensure!(
                        (n as u64) * 5 >= old * 4,
                        "{name} lost over 20% of its rows ({old} → {n}); review source coverage"
                    );
                }
                if boundary_area(s)?.is_some() {
                    let usable = out.records[before..]
                        .iter()
                        .filter(|r| r["lat"].is_number())
                        .count();
                    let previously_mapped = original
                        .iter()
                        .filter(|r| r["lat"].is_number())
                        .filter(|r| {
                            // The previous Gushan-only snapshot predates per-district provenance.
                            s.resources.len() == 1
                                || r["source_part"] == name.as_str()
                                || (r["source_part"].is_null()
                                    && r["district"] == "鼓山區"
                                    && name.ends_with("-鼓山區"))
                        })
                        .count();
                    ensure!(
                        usable * 5 >= previously_mapped * 4
                            && (usable > 0 || s.adapter == "kaohsiung_district_schedules"),
                        "abnormal loss of district-matched coordinates"
                    );
                }
            }
            let mut m = json!({"url":url,"sha256":hash(&bytes),"count":n});
            if let Some(transport) = dl.transport {
                m["sha256"] = transport["sha256"].clone();
                m["transport"] = transport;
            }
            if let Some(v) = dl.etag {
                m["etag"] = v.into();
            }
            if let Some(v) = dl.modified {
                m["last_modified"] = v.into();
            }
            metas.insert(name.clone(), m);
        } else {
            // Multi-resource source must retain each unchanged member independently.
            let unchanged = original.iter().filter(|r| {
                s.resources.len() == 1
                    || r["source_part"] == name.as_str()
                    || matches!(
                        (name.as_str(), r["kind"].as_str()),
                        ("city", Some("city_bin")) | ("venue", Some("venue_bin"))
                    )
            });
            let n = unchanged.clone().count();
            ensure!(
                n > 0 && prior["count"].as_u64() == Some(n as u64),
                "unusable prior member for 304 response"
            );
            let before = out.records.len();
            out.records.extend(unchanged.cloned());
            if s.adapter == "taichung_schedule" {
                // Address pins come from a separate reviewed edition, including on 304.
                crate::taichung_stops::apply_house_numbers(&mut out.records[before..])?;
            }
            metas.insert(name.clone(), prior.clone());
        }
    }
    let mut meta = snapshot_meta(reg, s);
    if s.adapter == "kaohsiung_district_schedules" {
        let edition = crate::kaohsiung_stops::township_edition()?;
        meta["reviewed_sources"] = edition.sources;
        out.missing_coordinates += edition.records.len();
        out.records.extend(edition.records);
    }
    if let Some(path) = stop_corrections(&s.adapter) {
        crate::stop_updates::apply(&mut out.records, path)?;
    }
    // Prior records served via 304 already have normalized IDs and ordered visits.
    finish(&s.adapter, &mut out.records)?;
    for row in &out.records {
        crate::adapters::validate_record(&s.adapter, row)?;
    }
    let new = index_records(&out.records)?;
    let old = index_records(original)?;
    let added = new.keys().filter(|k| !old.contains_key(*k)).count();
    let removed = old.keys().filter(|k| !new.contains_key(*k)).count();
    let changed = new
        .iter()
        .filter(|(k, v)| old.get(*k).is_some_and(|prev| prev != *v))
        .count();
    if s.adapter == "tainan_clothing_bins" {
        let references = crate::tainan_clothing::references()?;
        for key in ["coverage", "source_urls"] {
            meta[key] = references[key].clone();
        }
    }
    // An older quality copy can confirm the published stops but may never undo
    // a more recent revision accepted directly from the district.
    for (part, resource) in &metas {
        if let Some(checked) = resource["transport"]["quality_checked"].as_str() {
            let changed_part = new
                .iter()
                .any(|(id, row)| row["source_part"] == *part && old.get(id) != Some(row))
                || old
                    .iter()
                    .any(|(id, row)| row["source_part"] == *part && !new.contains_key(id));
            if changed_part {
                validate_mirror_revision(&previous, part, checked)?;
            }
        }
    }
    let reattributed = meta
        .as_object()
        .unwrap()
        .iter()
        .any(|(k, v)| previous.get(k) != Some(v))
        || s.resources
            .iter()
            .any(|(k, url)| previous["resources"][k]["url"].as_str() != Some(url));
    let update = previous.is_null() || added + removed + changed > 0 || reattributed;
    if weekly && update {
        if let Some(action) = schedule_review(&s.adapter, &old, &new) {
            return Ok(json!({
                "status": "review_required", "action": action, "added": added,
                "removed": removed, "changed": changed, "count": new.len(), "resources": metas
            }));
        }
    }
    if update {
        meta["retrieved_at"] = stamp.into();
        // Snapshot publication year; quarterly/weekly publisher release dates are not inferred from retrieval.
        meta["release_year"] = Utc::now()
            .with_timezone(&FixedOffset::east_opt(8 * 3600).unwrap())
            .year()
            .into();
        meta["resources"] = serde_json::to_value(metas.clone())?;
        write(&path, &snapshot_bytes(&meta, &out.records)?)?;
    }
    Ok(
        json!({"status":if update{"changed"}else{"unchanged"},"added":added,"removed":removed,"changed":changed,
        "count":out.records.len(),"resources":metas,"missing_coordinates":out.missing_coordinates,
        "district_mismatches":out.district_mismatches,"swapped_coordinates":out.swapped_coordinates}),
    )
}

pub fn complete_catalog(reg: &Registry, dir: &Path) -> Result<Value> {
    let listing = catalog(reg, dir)?;
    let expected = reg
        .source
        .iter()
        .filter(|s| reg.publishes_snapshot(s))
        .count();
    ensure!(
        listing["sources"]
            .as_array()
            .is_some_and(|items| items.len() == expected),
        "one or more approved source snapshots missing"
    );
    Ok(listing)
}

fn refresh_lock() -> Result<fs::File> {
    fs::create_dir_all("target")?;
    let guard = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open("target/weekly-refresh.lock")?;
    guard
        .try_lock_exclusive()
        .context("another weekly refresh is running")?;
    Ok(guard)
}

pub fn write_catalog(reg: &Registry, dir: &Path) -> Result<()> {
    let _guard = refresh_lock()?;
    let listing = complete_catalog(reg, dir)?;
    write(&dir.join("catalog.json"), &json_bytes(&listing)?)
}

pub fn run(reg: &Registry, dir: &Path, report: &Path, only: Option<&str>) -> Result<()> {
    let _guard = refresh_lock()?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .build()
        .into();
    let stamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let mut targets = BTreeMap::new();
    let mut taichung_schedule = None;
    for source in reg
        .source
        .iter()
        .filter(|s| reg.eligible(s) && s.weekly == "snapshot")
    {
        for (part, url) in &source.resources {
            let dataset = match source.id.as_str() {
                "taichung-stop-schedule" if part == "stops" => {
                    taichung_schedule = Some(url.as_str());
                    None
                }
                "kaohsiung-gushan-stop-schedule" => part.split_once('-').map(|(id, _)| id),
                "tainan-clothing-bins" if part == "permits" => Some("7003"),
                _ => None,
            };
            if let Some(id) = dataset {
                targets.insert(url.as_str(), id);
            }
        }
    }
    let kaohsiung_unreachable = std::cell::Cell::new(false);
    refresh_sources(
        reg,
        dir,
        report,
        &|url, prior| {
            municipal_download(
                url,
                &targets,
                &kaohsiung_unreachable,
                || {
                    timed_download(taichung_schedule == Some(url), |timeout| {
                        download(&agent, url, prior, timeout)
                    })
                },
                published_csv,
            )
        },
        &stamp,
        only,
    )
}

fn refresh_sources(
    reg: &Registry,
    dir: &Path,
    report: &Path,
    fetch: &impl Fn(&str, &Value) -> Result<Download>,
    stamp: &str,
    only: Option<&str>,
) -> Result<()> {
    // Preserve the last successful check independently of changes to a snapshot.
    let checks_path = dir.join("checks.json");
    let mut checks: BTreeMap<String, String> = match fs::read(&checks_path) {
        Ok(bytes) => serde_json::from_slice(&bytes).context("invalid snapshot check timestamps")?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
        Err(e) => return Err(e.into()),
    };
    checks.retain(|id, _| {
        reg.source.iter().any(|s| {
            s.id == *id
                && matches!(s.weekly.as_str(), "snapshot" | "release_check")
                && reg.eligible(s)
        })
    });
    let mut results = BTreeMap::new();
    let mut failures = 0;
    for s in reg
        .source
        .iter()
        .filter(|s| only.is_none_or(|id| s.id == id))
    {
        let result = match import(reg, s, dir, fetch, stamp, only.is_none()) {
            Ok(v) => v,
            Err(e) => {
                failures += 1;
                eprintln!("{}: {e:#}", s.id);
                json!({"status":"failed","error":format!("{e:#}")})
            }
        };
        if result["status"] == "review_required" {
            failures += 1;
            eprintln!("{}: {}", s.id, result["action"]);
        }
        if matches!(s.weekly.as_str(), "snapshot" | "release_check")
            && matches!(result["status"].as_str(), Some("changed" | "unchanged"))
        {
            checks.insert(s.id.clone(), stamp.to_owned());
        }
        println!("{}: {}", s.id, result["status"]);
        results.insert(s.id.clone(), result);
    }
    write(
        report,
        &json_bytes(&json!({"checked_at":stamp,"sources":results}))?,
    )?;
    let listing = catalog(reg, dir)?;
    write(&dir.join("catalog.json"), &json_bytes(&listing)?)?;
    write(&checks_path, &json_bytes(&json!(checks))?)?;
    if failures != 0 {
        bail!("{failures} source(s) failed; see {}", report.display())
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    fn registry() -> Registry {
        toml::from_str(include_str!("../../../data/sources.toml")).unwrap()
    }
    fn sample(value: &str) -> Download {
        Download {
            transport: None,
            received_at: None,
            bytes: Some(value.as_bytes().to_vec()),
            etag: None,
            modified: None,
        }
    }

    #[test]
    fn only_a_taichung_timeout_gets_one_longer_attempt() {
        let timeout = || {
            anyhow::Error::new(ureq::Error::Timeout(ureq::Timeout::Global))
                .context("HTTP download failed")
        };
        let mut deadlines = Vec::new();
        let recovered = timed_download(true, |deadline| {
            deadlines.push(deadline.as_secs());
            if deadlines.len() == 1 {
                Err(timeout())
            } else {
                Ok(sample("timetable"))
            }
        })
        .unwrap();
        assert_eq!(deadlines, [45, 90]);
        assert_eq!(recovered.bytes.unwrap(), b"timetable");

        for (eligible, first_error, expected_attempts) in [
            (true, timeout(), 2),
            (false, timeout(), 1),
            (true, anyhow::anyhow!("HTTP 403"), 1),
            (true, anyhow::anyhow!("expected data, received HTML"), 1),
        ] {
            let mut errors = [first_error, timeout()].into_iter();
            let mut attempts = 0;
            assert!(timed_download(eligible, |_| {
                attempts += 1;
                Err(errors.next().unwrap())
            })
            .is_err());
            assert_eq!(attempts, expected_attempts);
        }
    }

    #[test]
    fn only_static_resources_use_alternate_transports_after_connection_failure() {
        let targets = BTreeMap::from([
            ("district-one", "1"),
            ("district-two", "2"),
            ("permits", "7003"),
        ]);
        let offline = Cell::new(false);
        let mirror = |_: &str, _: &str| Ok(sample("mirror"));
        let invalid = municipal_download(
            "district-one",
            &targets,
            &offline,
            || anyhow::bail!("invalid data"),
            mirror,
        );
        assert!(invalid.is_err() && !offline.get());
        let unavailable =
            || Err(anyhow::Error::new(ureq::Error::HostNotFound).context("failed GET"));
        let first =
            municipal_download("district-one", &targets, &offline, unavailable, mirror).unwrap();
        assert_eq!(first.bytes.unwrap(), b"mirror");
        assert!(offline.get());
        municipal_download(
            "district-two",
            &targets,
            &offline,
            || panic!("district host already failed"),
            mirror,
        )
        .unwrap();
        assert!(
            municipal_download("live", &targets, &offline, unavailable, |_, _| panic!(
                "cached live source"
            ))
            .is_err()
        );
        let permits = municipal_download(
            "permits",
            &targets,
            &offline,
            || Ok(sample("city")),
            |_, _| panic!("other city"),
        )
        .unwrap();
        assert_eq!(permits.bytes.unwrap(), b"city");
    }

    #[test]
    fn older_national_copy_cannot_replace_newer_district_content() {
        let mut previous =
            json!({"retrieved_at":"2026-12-04T06:25:53Z","resources":{"district":{}}});
        assert!(validate_mirror_revision(&previous, "district", "2026-12-04T14:25:52").is_err());
        assert!(validate_mirror_revision(&previous, "district", "2026-12-04T14:25:53").is_ok());
        previous["resources"]["district"]["transport"] =
            json!({"quality_checked":"2026-12-02T10:00:00"});
        assert!(validate_mirror_revision(&previous, "district", "2026-12-03T12:00:00").is_ok());
    }

    #[test]
    fn manual_route_catalog_checks_provenance_and_skips_network() {
        let mut reg = registry();
        reg.source.retain(|s| s.adapter == "tainan_schedule");
        let source = &mut reg.source[0];
        let url =
            "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=123&ddsPageID=LINEINFO";
        source.weekly = "manual_snapshot".into();
        source.adapter = "ministry_reviewed_schedule".into();
        source.resources = BTreeMap::from([("D7001".into(), url.into())]);
        let source = &reg.source[0];
        let temp = tempfile::tempdir().unwrap();
        let stamp = "2026-12-04T05:00:00Z";
        assert!(!reg.eligible(source));
        assert!(reg.publishes_snapshot(source));
        let result = import(
            &reg,
            source,
            temp.path(),
            &|_, _| panic!("manual snapshot triggered a network read"),
            stamp,
            true,
        )
        .unwrap();
        assert_eq!(result["status"], "skipped");
        assert!(complete_catalog(&reg, temp.path()).is_err());
        let mut snap = snapshot_meta(&reg, source);
        snap["retrieved_at"] = stamp.into();
        snap["release_year"] = 2026.into();
        snap["records"] = json!([{"id":"D7001-1","district":"中西區","route_id":"D7001","route":"Test",
            "sequence":1,"addr":"Stop","time":"13:10","days":{"garbage":[1,2],"food":[],"recycling":[2]},
            "source_url":url,"lat":null,"lon":null}]);
        snap["resources"] = json!({"D7001":{"count":1,"url":url,"sha256":hash(b"reviewed page")}});
        let path = temp.path().join(format!("{}.json", source.id));
        write(&path, &json_bytes(&snap).unwrap()).unwrap();
        assert_eq!(
            complete_catalog(&reg, temp.path()).unwrap()["sources"][0]["count"],
            1
        );
        snap["resources"]["D7001"]["count"] = 2.into();
        assert!(validate_snapshot(&reg, source, &snap).is_err());
        snap["resources"]["D7001"]["count"] = 1.into();
        snap["records"][0]["source_url"] = "https://hwms.moenv.gov.tw/other".into();
        assert!(validate_snapshot(&reg, source, &snap).is_err());
    }

    #[test]
    fn clothing_inventory_keeps_unmapped_permits_and_checks_districts() {
        let mut reg = registry();
        reg.source.retain(|s| s.adapter == "taipei_clothing_bins");
        let dir = tempfile::tempdir().unwrap();
        let source = &reg.source[0];
        let csv = "核准編號,行政區,里別,臺北市核准地點,團體名稱,電話,經度,緯度\n\
                   540,信義區,景新,莊敬路239巷12號對面(1弄路口),台北市角落關懷協會,(02)25537117,121.5630116,25.02999655\n\
                   1060,文山區,景仁,景福街43號對面,台北市身障就業發展協會,,121.56559,25.02987\n\
                   501,中山區,中央,松江路123巷與伊通街口變電箱旁,臺北市視障藝文發展協會,,121.5347569,25.0529210.\n";
        let load = |csv: &str| {
            let (encoded, _, bad_encoding) = encoding_rs::BIG5.encode(csv);
            assert!(!bad_encoding);
            import(
                &reg,
                source,
                dir.path(),
                &|_, _| {
                    Ok(Download {
                        transport: None,
                        received_at: None,
                        bytes: Some(encoded.to_vec()),
                        etag: None,
                        modified: None,
                    })
                },
                "2026-12-03T18:00:00Z",
                true,
            )
        };
        let result = load(csv).unwrap();
        assert_eq!(result["count"], 3);
        assert_eq!(result["missing_coordinates"], 1);
        assert_eq!(result["district_mismatches"], 1);
        let path = dir.path().join("taipei-clothing-bins.json");
        let original = fs::read(&path).unwrap();
        let mut snapshot: Value = serde_json::from_slice(&original).unwrap();
        validate_snapshot(&reg, source, &snapshot).unwrap();
        let rows = snapshot["records"].as_array_mut().unwrap();
        assert_eq!(rows[0]["permit"], "1060");
        assert!(rows[0]["lat"].is_null() && rows[0]["lon"].is_null());
        assert_eq!(rows[1]["permit"], "501");
        assert!(rows[1]["lat"].is_null() && rows[1]["lon"].is_null());
        assert_eq!(rows[2]["permit"], "540");
        assert_eq!(rows[2]["lat"], 25.02999655);
        assert_eq!(rows[2]["operator"], "台北市角落關懷協會");
        rows[0]["lat"] = 25.02987.into();
        rows[0]["lon"] = 121.56559.into();
        assert!(validate_snapshot(&reg, source, &snapshot).is_err());
        assert_eq!(load(csv).unwrap()["status"], "unchanged");
        assert!(load(&csv.replace("1060,", "540,")).is_err());
        assert_eq!(original, fs::read(path).unwrap());
    }

    #[test]
    fn weekly_hsinchu_checks_the_edition_even_when_row_counts_match() {
        let visit = json!({"id":"old","timetable_source_url":"https://example.org"});
        let original = [visit.clone()];
        let old = index_records(&original).unwrap();
        let review = |row: Value| {
            schedule_review(
                "hsinchu_city_schedule",
                &old,
                &index_records(&[row]).unwrap(),
            )
        };
        assert_eq!(review(visit), None);
        assert!(review(json!({"id":"old"})).is_some());
        assert!(review(json!({"id":"new","timetable_source_url":"https://example.org"})).is_some());
    }

    #[test]
    fn weekly_rank_reuse_preserves_snapshot_and_last_successful_check() {
        let mut reg = registry();
        reg.source.retain(|s| s.adapter == "new_taipei_schedule");
        let source = &reg.source[0];
        let dir = tempfile::tempdir().unwrap();
        let report = dir.path().join("report.json");
        let path = dir.path().join(format!("{}.json", source.id));
        let checks = dir.path().join("checks.json");
        let mut header =
            "city,lineid,linename,rank,name,village,longitude,latitude,time,memo".to_owned();
        for prefix in ["garbage", "recycling", "foodscraps"] {
            for day in [
                "monday",
                "tuesday",
                "wednesday",
                "thursday",
                "friday",
                "saturday",
                "sunday",
            ] {
                header.push_str(&format!(",{prefix}{day}"));
            }
        }
        let run = |addr: &str, time: &str, stamp: &str| {
            let csv = format!(
                "{header}\n三重區,241009,路線9,1,{addr},慈生里,121.488124,25.080909,{time},{}\n",
                ",Y".repeat(21)
            );
            refresh_sources(
                &reg,
                dir.path(),
                &report,
                &|_, _| Ok(sample(&csv)),
                stamp,
                None,
            )
        };
        run("溪尾街196巷1號", "16:16", "2026-12-01T00:00:00Z").unwrap();
        run("溪尾街196巷1號", "16:30", "2026-12-08T00:00:00Z").unwrap();
        let previous = fs::read(&path).unwrap();
        let checked = fs::read(&checks).unwrap();
        assert!(run("三和路4段193號", "16:15", "2026-12-15T00:00:00Z").is_err());
        let result: Value = serde_json::from_slice(&fs::read(report).unwrap()).unwrap();
        assert_eq!(result["sources"][&source.id]["status"], "review_required");
        assert_eq!(previous, fs::read(path).unwrap());
        assert_eq!(checked, fs::read(checks).unwrap());
    }

    #[test]
    fn replay_and_failure_keep_atomic_place_snapshot() {
        let mut reg = registry();
        reg.source.retain(|s| s.adapter == "taipei_bins");
        let dir = tempfile::tempdir().unwrap();
        let s = &reg.source[0];
        let report = dir.path().join("report.json");
        let last_check = || {
            let bytes = fs::read(dir.path().join("checks.json")).unwrap();
            serde_json::from_slice::<BTreeMap<String, String>>(&bytes).unwrap()[&s.id].clone()
        };
        let head = "行政區,地址,經度,緯度,備註,設置單位\n";
        let city = "士林區,士東路,121.54,25.11,,環境保護局\n";
        let venue = "中山區,站點,121.47,25.02,三處,場域自行設置\n";
        let fetch = |url: &str, _: &Value| {
            Ok(sample(&format!(
                "{head}{}",
                if url == s.resources["city"] {
                    city
                } else {
                    venue
                }
            )))
        };
        let path = dir.path().join(format!("{}.json", s.id));
        let status = || {
            serde_json::from_slice::<Value>(&fs::read(&report).unwrap()).unwrap()["sources"][&s.id]
                .clone()
        };
        refresh_sources(
            &reg,
            dir.path(),
            &report,
            &fetch,
            "2026-01-01T00:00:00Z",
            None,
        )
        .unwrap();
        assert_eq!(status()["added"], 2);
        assert_eq!(last_check(), "2026-01-01T00:00:00Z");
        let original = fs::read(&path).unwrap();
        refresh_sources(
            &reg,
            dir.path(),
            &report,
            &fetch,
            "2026-01-02T00:00:00Z",
            None,
        )
        .unwrap();
        assert_eq!(status()["status"], "unchanged");
        assert_eq!(last_check(), "2026-01-02T00:00:00Z");
        assert_eq!(original, fs::read(&path).unwrap());
        let partial = |url: &str, _: &Value| {
            if url == s.resources["city"] {
                Ok(sample(&format!(
                    "{head}{}",
                    city.replace("士東路", "市區道路")
                )))
            } else {
                bail!("failed second resource")
            }
        };
        assert!(refresh_sources(
            &reg,
            dir.path(),
            &report,
            &partial,
            "2026-01-03T00:00:00Z",
            None
        )
        .is_err());
        assert_eq!(last_check(), "2026-01-02T00:00:00Z");
        assert_eq!(original, fs::read(path).unwrap());
    }
    #[test]
    fn boundary_catalogue_changes_require_review_without_advancing_verification() {
        let mut reg = registry();
        reg.source.retain(|s| s.weekly == "release_check");
        let workspace = tempfile::tempdir().unwrap();
        let dir = workspace.path().join("snapshots");
        fs::create_dir(&dir).unwrap();
        fs::create_dir(workspace.path().join("location")).unwrap();
        fs::write(
            workspace.path().join("location/source.toml"),
            "resource = 'https://www.tgos.tw/%E9%84%89.zip'\npublisher_updated = 2025-12-24",
        )
        .unwrap();
        let report = workspace.path().join("report.json");
        let test = |url: &str, license: &str, date: &str, stamp: &str| {
            let response = json!({"success":true,"result":{"datasetId":7441,"license":license,
                "modifiedDate":date,"distribution":[{"resourceFormat":"SHP","resourceDownloadUrl":url}]}});
            refresh_sources(
                &reg,
                &dir,
                &report,
                &|endpoint, _| {
                    assert_eq!(endpoint, reg.source[0].resources["metadata"]);
                    Ok(sample(&response.to_string()))
                },
                stamp,
                None,
            )
        };
        let url = "https://www.tgos.tw/鄉.zip";
        let current = "2025-12-24 13:40:01";
        let checked = "2026-12-03T00:00:00Z";
        test(url, "1", current, checked).unwrap();
        for (changed, license, date) in [
            ("https://www.tgos.tw/new.zip", "1", current),
            (url, "2", current),
            (url, "1", "2026-12-04 10:00:00"),
        ] {
            assert!(test(changed, license, date, "2026-12-10T00:00:00Z").is_err());
            let status: Value = serde_json::from_slice(&fs::read(&report).unwrap()).unwrap();
            let checks: Value =
                serde_json::from_slice(&fs::read(dir.join("checks.json")).unwrap()).unwrap();
            assert_eq!(
                status["sources"]["nlsc-township-boundaries"]["status"],
                "review_required"
            );
            assert_eq!(checks["nlsc-township-boundaries"], checked);
        }
    }

    #[test]
    fn disabled_and_withdrawn_do_not_touch_network() {
        let mut reg = registry();
        let dir = tempfile::tempdir().unwrap();
        reg.access.get_mut("taipei_open").unwrap().automated = "withdrawn".into();
        let calls = Cell::new(0);
        for s in reg.source.iter().filter(|s| !reg.eligible(s)) {
            let report = import(
                &reg,
                s,
                dir.path(),
                &|_, _| {
                    calls.set(calls.get() + 1);
                    bail!("unreachable")
                },
                "",
                true,
            )
            .unwrap();
            assert_eq!(report["status"], "skipped");
        }
        assert_eq!(calls.get(), 0);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
    }
    #[test]
    fn live_health_distinguishes_stale_gps_and_undated_estimates() {
        let stamp = "2026-12-04T09:00:00Z";
        let csv =
            b"lineid,car,time,latitude,longitude\n123,VEHICLE,2026/12/04 08:00:00,25.01,121.48\n";
        let result = live_health("new_taipei_positions", csv, stamp, 300).unwrap();
        assert_eq!(result["status"], "no_fresh_observations");
        assert_eq!(result["fresh"], 0);
        let position = br#"{"success":true,"data":[{"car":"VEHICLE","linid":"1","time":"2026-12-04 17:00:00","x":120.3,"y":22.9}]}"#;
        let result = live_health("tainan_positions", position, stamp, 300).unwrap();
        assert_eq!(result["fresh"], 1);
        assert!(!result.to_string().contains("VEHICLE"));
        let empty = br#"{"success":true,"errorCode":0,"data":[]}"#;
        let result = live_health("kaohsiung_estimates", empty, stamp, 600).unwrap();
        assert_eq!(result["status"], "valid_empty");
        assert!(result.get("newest_observation").is_none());
        assert!(live_health("kaohsiung_estimates", b"{}", stamp, 600).is_err());
    }
    #[test]
    fn gps_health_contains_no_vehicle_rows() {
        let reg = registry();
        let s = reg
            .source
            .iter()
            .find(|s| s.weekly == "health_check")
            .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let header = "lineid,car,time,latitude,longitude\n";
        for (row, status) in [
            ("", "valid_empty"),
            (
                "123,ABC-1234,2026/12/03 12:35:00,25.01,121.48\n",
                "reporting",
            ),
        ] {
            let v = import(
                &reg,
                s,
                dir.path(),
                &|_, _| Ok(sample(&format!("{header}{row}"))),
                "2026-12-03T04:35:00Z",
                true,
            )
            .unwrap();
            assert_eq!(v["status"], status);
            assert!(!v.to_string().contains("ABC-1234"));
            assert!(v.get("records").is_none());
        }
        assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
    }
}
