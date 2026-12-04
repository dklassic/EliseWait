use crate::adapters::{hash, time, Import};
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
struct SourceRow {
    #[serde(rename = "鄉鎮市")]
    district: String,
    #[serde(rename = "路線名稱")]
    route: String,
    #[serde(rename = "站序")]
    sequence: u32,
    #[serde(rename = "清運點名稱")]
    address: String,
    #[serde(rename = "表定時間")]
    time: String,
    #[serde(rename = "星期")]
    weekday: u8,
    #[serde(rename = "緯度")]
    lat: String,
    #[serde(rename = "經度")]
    lon: String,
}

// Plates are shared or missing on some routes; a visit is identified by the
// published route, sequence, address and time, independently of its weekdays.
#[derive(Ord, PartialOrd, Eq, PartialEq)]
struct Stop {
    district: String,
    route: String,
    sequence: u32,
    address: String,
    time: String,
}

#[derive(Default)]
struct Visit {
    point: Option<(f64, f64)>,
    days: BTreeSet<u8>,
    disputed: BTreeSet<u8>,
}

fn point(lat: &str, lon: &str) -> Result<Option<(f64, f64)>> {
    if lat.is_empty() || lon.is_empty() {
        return Ok(None);
    }
    let (lat, lon) = (lat.parse::<f64>()?, lon.parse::<f64>()?);
    ensure!(
        (20.0..=27.0).contains(&lat) && (116.0..=124.0).contains(&lon),
        "invalid Yilan stop coordinates"
    );
    Ok(Some((lat, lon)))
}

// Only a parenthetical, explicit weekday list can contradict the weekday column.
// Other parenthetical text includes village names and the run number.
fn weekday_disagrees(route: &str, weekday: u8) -> bool {
    let weekdays = ['一', '二', '三', '四', '五', '六', '日'];
    route.split(['(', '（']).skip(1).any(|part| {
        let Some((label, _)) = part.split_once([')', '）']) else {
            return false;
        };
        let Some(list) = label
            .strip_prefix(['週', '周'])
            .or_else(|| label.strip_prefix("星期"))
        else {
            return false;
        };
        let days: Vec<_> = list
            .chars()
            .filter(|c| !matches!(c, '、' | '，' | ','))
            .collect();
        !days.is_empty()
            && days.iter().all(|c| weekdays.contains(c))
            && !days.contains(&weekdays[usize::from(weekday - 1)])
    })
}

const LUODONG_PAGE: &str =
    "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6471200483&ddsPageID=LINEINFO";
const LUODONG_DAYS: [u8; 5] = [1, 2, 4, 5, 7];

// The township's fixed collection run G26510012 publishes these sites in order.
// Its material columns are per visit. Fuxing Road omits Thursday recycling.
const LUODONG_SITES: [(&str, &str, &str); 10] = [
    ("公正路390號", "07:30", "08:10"),
    ("復興路二段128號", "08:20", "08:40"),
    ("羅東火車站前站", "08:50", "09:10"),
    ("東宜二路停車場", "09:20", "09:40"),
    ("中正南路114號旁", "09:50", "10:10"),
    ("清潭路76號", "10:20", "10:40"),
    ("興東南路201號", "11:50", "12:20"),
    ("國華國中側門", "12:30", "13:00"),
    ("樟仔園", "13:10", "13:30"),
    ("維揚路132號", "13:40", "14:10"),
];

fn luodong_window(stop: &Stop, visit: &Visit) -> Option<(&'static str, &'static [u8])> {
    if stop.district != "羅東鎮"
        || stop.route != "早上定時定點"
        || !visit.days.iter().copied().eq(LUODONG_DAYS)
        || !visit.disputed.is_empty()
    {
        return None;
    }
    let &(site, start, end) = LUODONG_SITES.get(stop.sequence.checked_sub(1)? as usize)?;
    let (name, window) = stop.address.split_once("(日間定點)")?;
    let (from, until) = window.split_once('~')?;
    if name != site || stop.time != start || time(from).ok()? != start || time(until).ok()? != end {
        return None;
    }
    let recycling: &[u8] = if stop.sequence == 2 {
        &[1, 2, 5, 7]
    } else {
        &LUODONG_DAYS
    };
    Some((end, recycling))
}

pub fn normalize(bytes: &[u8], out: &mut Import) -> Result<()> {
    let mut csv = csv::ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(bytes);
    let headers = csv.headers()?;
    let columns = headers.iter().collect::<BTreeSet<_>>();
    ensure!(columns.len() == headers.len(), "duplicate Yilan column");
    for column in [
        "星期",
        "鄉鎮市",
        "站序",
        "表定時間",
        "路線名稱",
        "清運點名稱",
        "緯度",
        "經度",
    ] {
        ensure!(columns.contains(column), "missing Yilan column {column}");
    }
    let mut visits: BTreeMap<Stop, Visit> = BTreeMap::new();
    for (i, row) in csv.deserialize::<SourceRow>().enumerate() {
        let r = row.with_context(|| format!("invalid Yilan CSV row {}", i + 2))?;
        let district = r
            .district
            .strip_suffix("清潔隊")
            .unwrap_or(&r.district)
            .trim();
        ensure!(
            !district.is_empty() && !r.route.is_empty() && r.sequence > 0,
            "incomplete Yilan route or sequence on row {}",
            i + 2
        );
        ensure!(
            (1..=7).contains(&r.weekday),
            "invalid Yilan weekday on row {}",
            i + 2
        );
        let disputed = weekday_disagrees(&r.route, r.weekday);
        let stop = Stop {
            district: district.to_owned(),
            route: r.route,
            sequence: r.sequence,
            address: r.address,
            time: time(&r.time)?,
        };
        let visit = visits.entry(stop).or_default();
        if let Some(p) = point(&r.lat, &r.lon)? {
            ensure!(
                visit.point.is_none() || visit.point == Some(p),
                "conflicting coordinates for Yilan visit on row {}",
                i + 2
            );
            visit.point = Some(p);
        }
        if disputed {
            visit.disputed.insert(r.weekday);
        } else {
            visit.days.insert(r.weekday);
        }
    }
    ensure!(!visits.is_empty(), "Yilan download has no stop records");
    for (s, visit) in visits {
        let route_key = format!("{}\u{1f}{}", s.district, s.route);
        let route_id = &hash(route_key.as_bytes())[..20];
        let id = hash(
            format!(
                "{route_id}\u{1f}{}\u{1f}{}\u{1f}{}",
                s.sequence, s.address, s.time
            )
            .as_bytes(),
        )[..20]
            .to_owned();
        let (lat, lon) = visit.point.unzip();
        if lat.is_none() {
            out.missing_coordinates += 1;
        }
        let fixed_window = luodong_window(&s, &visit);
        let explicit_recycling = s.route.contains("資源回收車");
        let address = if s.address.is_empty() {
            format!("第 {} 站 / Stop {}", s.sequence, s.sequence)
        } else {
            s.address
        };
        let mut record = json!({"id":id,"route_id":route_id,"route":s.route,"district":s.district,"sequence":s.sequence,"addr":address,"time":s.time,"lat":lat,"lon":lon,"service_days":visit.days});
        if let Some((end, recycling)) = fixed_window {
            record["end_time"] = end.into();
            record["source_url"] = LUODONG_PAGE.into();
            record["days"] =
                json!({"garbage":LUODONG_DAYS,"food":LUODONG_DAYS,"recycling":recycling});
        }
        if explicit_recycling {
            record["days"] = json!({"recycling":visit.days});
        }
        if !visit.disputed.is_empty() {
            let label = visit
                .disputed
                .iter()
                .map(u8::to_string)
                .collect::<Vec<_>>()
                .join(", ");
            record["note"] = format!("星期欄與路線名稱不一致（{label}），請洽清潔隊。 Published weekday {label} conflicts with the route name. Confirm with the cleaning team.").into();
        }
        out.records.push(record);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn luodong_fixed_sites_require_the_two_editions_to_agree() {
        let cases = [
            (2, "復興路二段128號(日間定點)08:20~8:40", "08:20", 5),
            (3, "羅東火車站前站(日間定點)08:50~09:10", "08:50", 5),
            (2, "復興路二段128號(日間定點)08:20~8:45", "08:20", 5),
            (2, "復興路二段130號(日間定點)08:20~8:40", "08:20", 5),
            (3, "羅東火車站前站(日間定點)08:50~09:10", "08:51", 5),
            (1, "公正路390號(日間定點)07:30~08:10", "07:30", 4),
        ];
        let mut csv = String::from("星期,鄉鎮市,站序,表定時間,路線名稱,清運點名稱,緯度,經度\n");
        for (sequence, name, time, count) in cases {
            for day in LUODONG_DAYS.iter().take(count) {
                csv.push_str(&format!(
                    "{day},羅東鎮清潔隊,{sequence},{time},早上定時定點,{name},24.6,121.7\n"
                ));
            }
        }
        let mut out = Import::default();
        normalize(csv.as_bytes(), &mut out).unwrap();
        let joined: Vec<_> = out
            .records
            .iter()
            .filter(|r| r["source_url"] == LUODONG_PAGE)
            .collect();
        assert_eq!(joined.len(), 2);
        let fuxing = joined.iter().find(|r| r["sequence"] == 2).unwrap();
        assert_eq!(fuxing["id"], "0eff117a6e57192c2e7f");
        assert_eq!(fuxing["end_time"], "08:40");
        assert_eq!(fuxing["days"]["recycling"], json!([1, 2, 5, 7]));
        let station = joined.iter().find(|r| r["sequence"] == 3).unwrap();
        assert_eq!(station["end_time"], "09:10");
        assert_eq!(station["days"]["recycling"], json!(LUODONG_DAYS));
        assert!(out
            .records
            .iter()
            .filter(|r| r.get("source_url").is_none())
            .all(|r| r.get("end_time").is_none() && r.get("days").is_none()));
    }

    #[test]
    fn distinguishes_service_days_and_resolves_explicit_weekday_conflicts() {
        let csv = "星期,鄉鎮市,站序,表定時間,車號,路線名稱,清運點名稱,緯度,經度\n\
            2,三星鄉清潔隊,1,16:05,,尚富區(周二),大德路,24.6,121.7\n\
            6,三星鄉清潔隊,1,16:05,,尚富區(周二),大德路,24.6,121.7\n\
            5,宜蘭市清潔隊,1,18:21,,資源回收車(第一車次),,,\n\
            1,宜蘭市清潔隊,1,18:21,,資源回收車(第一車次),,,\n\
            5,宜蘭市清潔隊,1,18:24,,資源回收車(第一車次),,,\n\
            4,三星鄉清潔隊,2,16:10,,尚富區(周二),路口,24.6,121.7\n";
        let mut out = Import::default();
        normalize(csv.as_bytes(), &mut out).unwrap();
        assert_eq!(out.records.len(), 4);
        assert_eq!(out.missing_coordinates, 2);
        let sam = out.records.iter().find(|r| r["addr"] == "大德路").unwrap();
        assert_eq!(sam["service_days"], json!([2]));
        assert!(sam.get("days").is_none());
        assert!(sam["note"].as_str().unwrap().contains('6'));
        let unresolved = out.records.iter().find(|r| r["addr"] == "路口").unwrap();
        assert_eq!(unresolved["service_days"], json!([]));
        let recycling = out.records.iter().find(|r| r["time"] == "18:21").unwrap();
        assert_eq!(recycling["days"], json!({"recycling":[1,5]}));
        assert!(recycling["lat"].is_null() && recycling["lon"].is_null());
        assert_eq!(recycling["district"], "宜蘭市");
        assert_eq!(
            out.records
                .iter()
                .map(|r| r["id"].as_str().unwrap())
                .collect::<BTreeSet<_>>()
                .len(),
            4
        );
    }
}
