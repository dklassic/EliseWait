use anyhow::{bail, ensure, Context, Result};
use chrono::{NaiveDateTime, NaiveTime};
use csv::{ReaderBuilder, StringRecord};
use encoding_rs::BIG5;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{borrow::Cow, collections::BTreeMap};

pub const SCHEDULE_ADAPTERS: &[&str] = &[
    "taipei_schedule",
    "new_taipei_schedule",
    "tainan_schedule",
    "keelung_schedule",
    "kaohsiung_district_schedules",
    "hsinchu_city_schedule",
    "taichung_schedule",
    "yilan_schedule",
    "ministry_reviewed_schedule",
];

pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn key(parts: &[&str]) -> String {
    hash(parts.join("\u{1f}").as_bytes())[..20].to_owned()
}

#[derive(Default)]
pub struct Import {
    pub records: Vec<Value>,
    pub observation_times: Vec<NaiveDateTime>,
    pub missing_coordinates: usize,
    pub swapped_coordinates: usize,
    pub district_mismatches: usize,
}
struct Row<'a> {
    headers: &'a BTreeMap<String, usize>,
    values: &'a StringRecord,
}
impl Row<'_> {
    fn get(&self, column: &str) -> &str {
        self.values[self.headers[column]].trim()
    }
    fn required(&self, column: &str) -> Result<&str> {
        let s = self.get(column);
        ensure!(!s.is_empty(), "empty field {column}");
        Ok(s)
    }
    fn point(
        &self,
        x: &str,
        y: &str,
        out: &mut Import,
        optional: bool,
    ) -> Result<(Option<f64>, Option<f64>)> {
        let parse = |v: &str| v.trim().trim_end_matches(',').trim().parse::<f64>().ok();
        let (lon, lat) = (parse(self.get(x)), parse(self.get(y)));
        let in_taiwan =
            |lon: f64, lat: f64| (116.0..=124.0).contains(&lon) && (20.0..=27.0).contains(&lat);
        if let (Some(lon), Some(lat)) = (lon, lat) {
            if in_taiwan(lon, lat) {
                return Ok((Some(lat), Some(lon)));
            }
            if in_taiwan(lat, lon) {
                out.swapped_coordinates += 1;
                return Ok((Some(lon), Some(lat)));
            }
        }
        ensure!(optional, "invalid coordinates");
        out.missing_coordinates += 1;
        Ok((None, None))
    }
}
pub(crate) fn time(raw: &str) -> Result<String> {
    // Taipei publishes after-midnight departures as 24xx on the original service day.
    if let Some(minutes) = raw.strip_prefix("24") {
        let minutes = minutes.strip_prefix(':').unwrap_or(minutes);
        if minutes.len() == 2 && minutes.parse::<u8>().is_ok_and(|m| m < 60) {
            return Ok(format!("24:{minutes}"));
        }
    }
    for fmt in ["%H:%M", "%H%M"] {
        if let Ok(t) = NaiveTime::parse_from_str(raw, fmt) {
            return Ok(t.format("%H:%M").to_string());
        }
    }
    bail!("unrecognized local time {raw:?}")
}

const DAYS: [&str; 7] = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
];
fn days(r: &Row, prefix: &str) -> Result<Vec<usize>> {
    let mut result = vec![];
    for (i, day) in DAYS.iter().enumerate() {
        match r.get(&format!("{prefix}{day}")) {
            "Y" => result.push(i + 1),
            "" => (),
            v => bail!("invalid weekday flag {v}"),
        }
    }
    Ok(result)
}

fn required_columns(adapter: &str) -> Result<Vec<String>> {
    let cols = match adapter {
        "taipei_schedule" => "行政區 里別 路線 車次 地點 經度 緯度 抵達時間 離開時間",
        "new_taipei_schedule" => {
            "city lineid linename rank name village longitude latitude time memo"
        }
        "taipei_bins" => "行政區 地址 經度 緯度 備註 設置單位",
        "taipei_clothing_bins" => "核准編號 行政區 里別 臺北市核准地點 團體名稱 電話 經度 緯度",
        "taipei_facilities" => "行政區 分隊 電話 地址 備註 經度 緯度",
        "taipei_recycling" => "序號 大類別 子類別 說明 回收時間",
        "new_taipei_positions" => "lineid car time latitude longitude",
        _ => bail!("unknown adapter {adapter}"),
    };
    let mut cols: Vec<_> = cols.split_whitespace().map(str::to_string).collect();
    if adapter == "new_taipei_schedule" {
        for prefix in ["garbage", "recycling", "foodscraps"] {
            for day in DAYS {
                cols.push(format!("{prefix}{day}"));
            }
        }
    }
    Ok(cols)
}

// The Tainan download has stop-level weekdays for garbage and recycling only.
fn tainan_days(raw: &str) -> Result<Vec<usize>> {
    if raw == "無清運" {
        return Ok(vec![]);
    }
    let mut days = Vec::new();
    for value in raw.split('、') {
        let day = ["一", "二", "三", "四", "五", "六", "日"]
            .iter()
            .position(|day| *day == value.trim())
            .with_context(|| format!("unknown Tainan weekday {value:?}"))?
            + 1;
        ensure!(!days.contains(&day), "duplicate Tainan weekday");
        days.push(day);
    }
    days.sort_unstable();
    Ok(days)
}

fn tainan_stops(bytes: &[u8], out: &mut Import) -> Result<()> {
    let response: Value = serde_json::from_slice(bytes)?;
    ensure!(
        response["success"] == true && response["errorCode"] == 0,
        "Tainan download returned an error"
    );
    for row in response["data"]
        .as_array()
        .context("missing Tainan stop records")?
    {
        let field = |key: &str| {
            row[key]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .with_context(|| format!("missing Tainan field {key}"))
        };
        let district = field("AREA")?;
        let route = field("ROUTEID")?;
        let sequence = row["ROUTEORDER"]
            .as_u64()
            .context("missing stop sequence")?;
        let route_id = format!("{district}-{route}");
        let stop = json!({"id":format!("{route_id}-{sequence}"),"route_id":route_id,"route":route,
            "district":district,"sequence":sequence,"village":field("VILLAGE")?,
            "addr":field("POINTNAME")?,"time":time(field("TIME")?)?,
            "lon":row["LONGITUDE"], "lat":row["LATITUDE"],
            "days":{"garbage":tainan_days(field("WORKDAY")?)?,"recycling":tainan_days(field("RECYCLEDAY")?)?}});
        validate_record("tainan_schedule", &stop)?;
        out.records.push(stop);
    }
    Ok(())
}

pub fn normalize(adapter: &str, part: &str, bytes: &[u8], out: &mut Import) -> Result<()> {
    let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    match adapter {
        "tainan_schedule" => return tainan_stops(bytes, out),
        "keelung_schedule" => return crate::keelung_stops::normalize(bytes, out),
        "kaohsiung_district_schedules" => {
            return crate::kaohsiung_stops::normalize(part, bytes, out)
        }
        "hsinchu_city_schedule" => return crate::hsinchu_city_stops::normalize(bytes, out),
        "taichung_schedule" => return crate::taichung_stops::normalize(bytes, out),
        "yilan_schedule" => return crate::yilan_stops::normalize(bytes, out),
        _ => {}
    }
    let contents = match std::str::from_utf8(bytes) {
        Ok(text) => Cow::Borrowed(text),
        Err(_) if adapter.starts_with("taipei_") => BIG5
            .decode_without_bom_handling_and_without_replacement(bytes)
            .context("invalid Big5 source")?,
        Err(e) => return Err(e.into()),
    };
    let mut csv = ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(contents.as_bytes());
    let header = csv.headers()?.clone();
    let headers: BTreeMap<_, _> = header
        .iter()
        .enumerate()
        .map(|(i, h)| (h.to_owned(), i))
        .collect();
    ensure!(headers.len() == header.len(), "duplicate column");
    for column in required_columns(adapter)? {
        ensure!(headers.contains_key(&column), "missing column {column}");
    }
    let start = out.records.len();
    for (i, record) in csv.records().enumerate() {
        let record = record?;
        let row = Row {
            headers: &headers,
            values: &record,
        };
        if let Some(v) = normalize_row(adapter, part, &row, out)
            .with_context(|| format!("{part}: CSV row {}", i + 2))?
        {
            out.records.push(v);
        }
    }
    if adapter == "taipei_clothing_bins" {
        let rows = &mut out.records[start..];
        let mismatches = crate::district_points::district_mismatches("taipei", rows)?;
        out.district_mismatches += mismatches.len();
        for index in mismatches {
            rows[index]["lat"] = Value::Null;
            rows[index]["lon"] = Value::Null;
        }
    }
    Ok(())
}

fn normalize_row(adapter: &str, part: &str, r: &Row, out: &mut Import) -> Result<Option<Value>> {
    let result = match adapter {
        "taipei_schedule" => {
            let (lat, lon) = r.point("經度", "緯度", out, false)?;
            let district = r.required("行政區")?;
            let name = r.required("路線")?;
            let run = r.required("車次")?;
            let addr = r.required("地點")?;
            let route_id = key(&[district, name, run]);
            let start = time(r.required("抵達時間")?)?;
            json!({"id":key(&[&route_id,addr]),"route_id":route_id,"route":name,"run":run,"district":district,
                "village":r.get("里別"),"addr":addr,"lat":lat,"lon":lon,"time":start,"end_time":time(r.required("離開時間")?)?})
        }
        "new_taipei_schedule" => {
            let (lat, lon) = r.point("longitude", "latitude", out, false)?;
            let route_id = r.required("lineid")?;
            let sequence = r.required("rank")?.parse::<u32>()?;
            let mut v = json!({"id":format!("{route_id}-{sequence}"),"district":r.required("city")?,"village":r.get("village"),
                "route_id":route_id,"route":r.required("linename")?,"sequence":sequence,"addr":r.required("name")?,
                "lat":lat,"lon":lon,"time":time(r.required("time")?)?,"days":{"garbage":days(r,"garbage")?,
                "recycling":days(r,"recycling")?,"food":days(r,"foodscraps")?}});
            if !r.get("memo").is_empty() {
                v["note"] = r.get("memo").into();
            }
            v
        }
        "taipei_clothing_bins" => {
            let permit = r.required("核准編號")?;
            let (lat, lon) = r.point("經度", "緯度", out, true)?;
            json!({"id":permit,"permit":permit,"kind":"clothing_bin","district":r.required("行政區")?,
                "village":r.get("里別"),"addr":r.required("臺北市核准地點")?,"operator":r.required("團體名稱")?,
                "phone":r.get("電話"),"lat":lat,"lon":lon})
        }
        "taipei_bins" | "taipei_facilities" => {
            let (lat, lon) = r.point("經度", "緯度", out, true)?;
            let addr = r.required("地址")?;
            let district = r.required("行政區")?;
            let kind = match part {
                "city" => "city_bin",
                "venue" => "venue_bin",
                "facilities" => "timed_facility",
                _ => bail!("unknown place type"),
            };
            let mut v = json!({"id":key(&[kind,district,addr]),"district":district,"addr":addr,"lat":lat,"lon":lon,
                "kind":kind,"note":r.get("備註")});
            if adapter == "taipei_bins" {
                v["operator"] = r.required("設置單位")?.into();
            } else {
                v["operator"] = r.get("分隊").into();
                v["phone"] = r.get("電話").into();
            }
            v
        }
        "taipei_recycling" => json!({"id":r.required("序號")?,"category":r.required("大類別")?,
            "subcategory":r.required("子類別")?,"description":r.required("說明")?,"collection":r.required("回收時間")?}),
        "new_taipei_positions" => {
            r.point("longitude", "latitude", out, false)?;
            r.required("car")?;
            r.required("lineid")?;
            let dt = NaiveDateTime::parse_from_str(r.required("time")?, "%Y/%m/%d %H:%M:%S")?;
            out.observation_times.push(dt);
            return Ok(None);
        }
        _ => bail!("unknown adapter"),
    };
    Ok(Some(result))
}

// The Taipei exports have no persistent IDs. When multiple visits/sites share an
// address, place them in a deterministic order before suffixing the duplicate ID.
pub fn finish(adapter: &str, records: &mut [Value]) -> Result<()> {
    records.sort_by_cached_key(|v| {
        (
            v["id"].as_str().unwrap_or_default().to_owned(),
            v["time"].as_str().unwrap_or_default().to_owned(),
            v.to_string(),
        )
    });
    let mut prev = String::new();
    let mut count = 0;
    for v in records.iter_mut() {
        let id = v["id"].as_str().context("missing id")?.to_owned();
        if id == prev {
            ensure!(
                matches!(
                    adapter,
                    "taipei_bins" | "taipei_schedule" | "taipei_facilities"
                ),
                "duplicate publisher ID {id}"
            );
            count += 1;
            v["id"] = format!("{id}-{count}").into();
        } else {
            prev = id;
            count = 1;
        }
    }
    if adapter == "taipei_schedule" {
        records.sort_by_cached_key(|v| {
            (
                v["route_id"].to_string(),
                v["time"].to_string(),
                v["end_time"].to_string(),
                v["id"].to_string(),
            )
        });
        let mut route = String::new();
        let mut seq = 0;
        for v in records.iter_mut() {
            let id = v["route_id"].as_str().unwrap();
            if id != route {
                route = id.to_owned();
                seq = 0;
            }
            seq += 1;
            v["sequence"] = seq.into();
        }
    }
    records.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    Ok(())
}

/// Check committed and newly generated snapshots with the same semantic constraints.
pub fn validate_record(adapter: &str, v: &Value) -> Result<()> {
    let required = match adapter {
        "hsinchu_city_schedule" => &["route_id", "route", "run", "addr", "time"][..],
        "ministry_reviewed_schedule" => &["route_id", "route", "addr", "time"][..],
        name if SCHEDULE_ADAPTERS.contains(&name) => {
            &["district", "route_id", "route", "addr", "time"][..]
        }
        "taipei_bins" | "taipei_facilities" => &["district", "addr", "operator", "kind"],
        "taipei_clothing_bins" | "tainan_clothing_bins" => {
            &["district", "addr", "operator", "kind", "permit"]
        }
        "reviewed_clothing_bins" => &["addr", "kind"],
        "taipei_recycling" => &["category", "subcategory", "description", "collection"],
        _ => bail!("unsupported static snapshot: {adapter}"),
    };
    if matches!(
        adapter,
        "hsinchu_city_schedule" | "ministry_reviewed_schedule"
    ) {
        ensure!(
            v["district"].is_string(),
            "missing district field (use an empty string when unreported)"
        );
    }
    for key in required {
        ensure!(
            v[*key].as_str().is_some_and(|s| !s.trim().is_empty()),
            "missing {key} on {}",
            v["id"]
        );
    }
    if adapter != "taipei_recycling" {
        let valid = match (v.get("lat"), v.get("lon")) {
            (Some(Value::Null), Some(Value::Null)) => {
                matches!(
                    adapter,
                    "taipei_bins"
                        | "taipei_facilities"
                        | "taipei_clothing_bins"
                        | "reviewed_clothing_bins"
                        | "tainan_clothing_bins"
                        | "yilan_schedule"
                        | "kaohsiung_district_schedules"
                        | "hsinchu_city_schedule"
                        | "taichung_schedule"
                        | "ministry_reviewed_schedule"
                )
            }
            (Some(lat), Some(lon)) => {
                lat.as_f64().is_some_and(|d| (20.0..=27.0).contains(&d))
                    && lon.as_f64().is_some_and(|d| (116.0..=124.0).contains(&d))
            }
            _ => false,
        };
        ensure!(valid, "invalid coordinate on {}", v["id"]);
    }
    if adapter == "kaohsiung_district_schedules" {
        if let Some(end) = v.get("end_time") {
            time(end.as_str().context("invalid stop departure")?)?;
        }
    }
    if SCHEDULE_ADAPTERS.contains(&adapter) {
        time(v["time"].as_str().unwrap())?;
        ensure!(
            v["sequence"].as_u64().is_some_and(|n| n > 0),
            "invalid stop sequence"
        );
        let required: &[&str] = match adapter {
            "new_taipei_schedule" | "ministry_reviewed_schedule" => {
                &["garbage", "recycling", "food"]
            }
            "tainan_schedule" | "taichung_schedule" => &["garbage", "recycling"],
            _ => &[],
        };
        for &stream in required {
            ensure!(
                v["days"][stream].is_array(),
                "missing weekdays for {stream}"
            );
        }
        if let Some(flags) = v.get("days") {
            for (stream, days) in flags.as_object().context("invalid days")? {
                ensure!(
                    matches!(stream.as_str(), "garbage" | "food" | "recycling"),
                    "unknown stream {stream}"
                );
                validate_days(days)?;
            }
        }
        if let Some(days) = v.get("service_days") {
            validate_days(days)?;
        }
        if matches!(adapter, "taipei_schedule" | "keelung_schedule") {
            time(v["end_time"].as_str().context("missing end time")?)?;
        }
    } else if matches!(adapter, "reviewed_clothing_bins" | "tainan_clothing_bins") {
        ensure!(
            v["kind"] == "clothing_bin",
            "wrong clothing-bin record type"
        );
        let district = v["district"]
            .as_str()
            .context("invalid clothing-bin district")?;
        ensure!(
            !district.trim().is_empty() || v["lat"].is_null(),
            "a mapped clothing bin needs a district"
        );
        if let Some(note) = v.get("note") {
            ensure!(
                crate::district_points::bilingual(note),
                "invalid clothing-bin access note"
            );
        }
    } else if adapter == "taipei_clothing_bins" {
        ensure!(
            v["kind"] == "clothing_bin" && v["id"] == v["permit"],
            "wrong clothing-bin kind or permit identifier"
        );
    } else if matches!(adapter, "taipei_bins" | "taipei_facilities") {
        ensure!(
            matches!(
                (adapter, v["kind"].as_str()),
                ("taipei_bins", Some("city_bin" | "venue_bin"))
                    | ("taipei_facilities", Some("timed_facility"))
            ),
            "wrong place type"
        );
    }
    Ok(())
}

fn validate_days(value: &Value) -> Result<()> {
    let mut previous = 0;
    for d in value.as_array().context("invalid weekdays")? {
        let day = d.as_u64().context("invalid weekday")?;
        ensure!(previous < day && day <= 7, "invalid weekday order");
        previous = day;
    }
    Ok(())
}
