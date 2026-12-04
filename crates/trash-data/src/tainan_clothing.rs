use anyhow::{ensure, Context, Result};
use chrono::{DateTime, FixedOffset, NaiveDate};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
};

pub fn references() -> Result<Value> {
    let name = "data/clothing/tainan-pins.json";
    let path = if cfg!(test) {
        format!("../../{name}")
    } else {
        name.to_string()
    };
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

pub fn taiwan_date(stamp: &str) -> Result<NaiveDate> {
    Ok(DateTime::parse_from_rfc3339(stamp)?
        .with_timezone(&FixedOffset::east_opt(8 * 3600).unwrap())
        .date_naive())
}

/// Validate the published period and the independently reviewed evidence behind each map pin.
pub fn validate(snapshot: &Value, rows: &[Value]) -> Result<()> {
    let refs = references()?;
    ensure!(
        snapshot["resources"]["permits"]["count"].as_u64() == Some(rows.len() as u64),
        "incorrect Tainan placement count"
    );
    ensure!(
        refs["source_urls"] == snapshot["source_urls"] && refs["coverage"] == snapshot["coverage"],
        "Tainan permit citations changed"
    );
    let day = taiwan_date(
        snapshot["retrieved_at"]
            .as_str()
            .context("missing Tainan import date")?,
    )?;
    let mut permits = BTreeSet::new();
    for row in rows {
        let terms = row["permit_periods"]
            .as_array()
            .context("missing Tainan permit periods")?;
        let mut names = BTreeSet::new();
        for term in terms {
            let from: NaiveDate = serde_json::from_value(term["from"].clone())?;
            let through: NaiveDate = serde_json::from_value(term["through"].clone())?;
            let permit = term["permit"].as_str().context("missing Tainan permit")?;
            ensure!(
                (from..=through).contains(&day) && permits.insert(permit),
                "duplicate or inactive Tainan permit {permit}"
            );
            names.insert(permit);
        }
        let id = row["id"].as_str().context("missing Tainan placement ID")?;
        let code = id
            .strip_prefix("tainan-")
            .context("invalid Tainan placement ID")?;
        ensure!(
            names.contains(format!("南市舊衣字第{code}號").as_str())
                && names.into_iter().collect::<Vec<_>>().join("、") == row["permit"],
            "Tainan placement ID or permit group changed"
        );
        if !row["lat"].is_null() {
            let pin = &refs["pins"][id];
            ensure!(
                terms.len() == 1
                    && ["district", "addr", "lat", "lon"]
                        .iter()
                        .all(|k| pin[*k] == row[*k]),
                "unverified Tainan coordinate for {id}"
            );
        }
    }
    Ok(())
}

fn roc_date(value: &str) -> Result<NaiveDate> {
    let parts: Vec<_> = value.trim().split('/').collect();
    ensure!(parts.len() == 3, "invalid ROC date {value}");
    let year: i32 = parts[0].parse()?;
    ensure!((1..1000).contains(&year), "invalid ROC year {value}");
    NaiveDate::from_ymd_opt(1911 + year, parts[1].parse()?, parts[2].parse()?)
        .with_context(|| format!("invalid ROC date {value}"))
}

pub fn placements(bytes: &[u8], day: NaiveDate, prior: &[Value]) -> Result<Vec<Value>> {
    let source: Value = serde_json::from_slice(bytes)?;
    ensure!(
        source["success"] == true && source["errorCode"] == 0,
        "Tainan permit download failed"
    );
    let refs = references()?;
    let pins = refs["pins"]
        .as_object()
        .context("missing reviewed Tainan pins")?;
    let mut unique = BTreeSet::new();
    let prior_sites: BTreeMap<_, _> = prior
        .iter()
        .filter_map(|r| {
            Some((
                (r["district"].as_str()?, r["addr"].as_str()?),
                r["id"].as_str()?,
            ))
        })
        .collect();
    let mut sites = BTreeMap::<(String, String), BTreeMap<String, Value>>::new();
    for row in source["data"].as_array().context("missing permit data")? {
        let field = |key: &str| {
            row[key]
                .as_str()
                .with_context(|| format!("missing permit field {key}"))
        };
        let permit: String = field("核定編號")?.split_whitespace().collect();
        let code = permit
            .strip_prefix("南市舊衣字第")
            .and_then(|p| p.strip_suffix('號'))
            .context("unrecognized permit")?;
        let (group, serial) = code.split_once('-').context("invalid permit code")?;
        ensure!(
            [group, serial]
                .iter()
                .all(|v| !v.is_empty() && v.bytes().all(|c| c.is_ascii_digit())),
            "invalid permit {permit}"
        );
        ensure!(
            unique.insert(permit.clone()),
            "duplicate Tainan permit {permit}"
        );
        let term = field("核准設置期間")?;
        let (from, through) = term
            .split_once(['~', '-', '～'])
            .context("missing permit term")?;
        let (from, through) = (roc_date(from)?, roc_date(through)?);
        ensure!(from <= through, "reversed permit term {permit}");
        if !(from..=through).contains(&day) {
            continue;
        }
        let district = field("區域")?.trim();
        let addr = field("申請位置")?
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let operator = field("申請協會")?.trim();
        ensure!(
            !addr.is_empty() && !district.is_empty() && !operator.is_empty(),
            "incomplete Tainan placement {permit}"
        );
        let entry = json!({"permit":permit, "from":from, "through":through, "operator":operator, "village":field("里別")?.trim()});
        sites
            .entry((district.to_owned(), addr))
            .or_default()
            .insert(format!("tainan-{code}"), entry);
    }
    ensure!(!unique.is_empty(), "empty Tainan permit register");
    let mut records = Vec::new();
    for ((district, addr), permits) in sites {
        let id = prior_sites
            .get(&(district.as_str(), addr.as_str()))
            .copied()
            .filter(|id| permits.contains_key(*id))
            .unwrap_or_else(|| permits.first_key_value().unwrap().0.as_str());
        let names = |key: &str| {
            permits
                .values()
                .filter_map(|v| v[key].as_str())
                .filter(|s| !s.is_empty())
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect::<Vec<_>>()
                .join("、")
        };
        let mut record = json!({"id":id, "kind":"clothing_bin", "district":district, "addr":addr,
            "operator":names("operator"),"village":names("village"),"permit":names("permit"),
            "permit_periods":permits.values().map(|v|json!({"permit":v["permit"],"from":v["from"],"through":v["through"]})).collect::<Vec<_>>(),
            "lat":null, "lon":null});
        if permits.len() > 1 {
            let count = permits.len();
            record["note"] = json!({"en":format!("The city lists {count} permits at this address."),"zh-Hant-TW":format!("市府在此地址列有 {count} 個核准編號。")});
        } else if let Some(pin) = pins.get(id) {
            if pin["addr"] == addr && pin["district"] == district {
                record["lat"] = pin["lat"].clone();
                record["lon"] = pin["lon"].clone();
            }
        }
        records.push(record);
    }
    for i in crate::district_points::district_mismatches("tainan", &records)? {
        records[i]["lat"] = Value::Null;
        records[i]["lon"] = Value::Null;
    }
    // A genuine deadline can retire a whole cohort even while its permits remain in the city file.
    let today = day.to_string();
    let still_expected = prior
        .iter()
        .filter(|record| {
            record["permit_periods"].as_array().is_none_or(|permits| {
                permits
                    .iter()
                    .any(|p| p["through"].as_str().is_none_or(|d| d >= today.as_str()))
            })
        })
        .count();
    ensure!(
        records.len() * 5 >= still_expected * 4,
        "Tainan register lost over 20% of in-term destinations"
    );
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(code: &str, addr: &str, term: &str) -> Value {
        json!({"核定編號": format!("南市舊衣字第 {code}號"), "申請位置":addr,"區域":"佳里區","核准設置期間":term,"申請協會":"團體","里別":""})
    }
    fn read(rows: Vec<Value>) -> Result<Vec<Value>> {
        placements(
            &serde_json::to_vec(&json!({"success":true,"errorCode":0,"data":rows}))?,
            NaiveDate::from_ymd_opt(2026, 12, 4).unwrap(),
            &[],
        )
    }
    #[test]
    fn expires_an_entire_cohort_and_retains_the_identifier_when_a_second_permit_is_added() {
        let day = NaiveDate::from_ymd_opt(2026, 12, 4).unwrap();
        let input = |rows: Vec<Value>| {
            serde_json::to_vec(&json!({"success":true,"errorCode":0,"data":rows})).unwrap()
        };
        let older = fixture("004-99", "佳北路349號對面", "115/1/1~115/12/4");
        let prior = placements(&input(vec![older.clone()]), day, &[]).unwrap();
        let updated = placements(
            &input(vec![
                older.clone(),
                fixture("004-98", "佳北路349號對面", "115/12/4~115/12/4"),
            ]),
            day,
            &prior,
        )
        .unwrap();
        assert_eq!(updated[0]["id"], prior[0]["id"]);
        assert!(
            placements(&input(vec![older]), day.succ_opt().unwrap(), &updated)
                .unwrap()
                .is_empty()
        );
        assert!(placements(&input(vec![]), day, &prior).is_err());
    }

    #[test]
    fn retain_verified_positions_only_for_an_exact_permit_and_active_placement() {
        let active = fixture("004-99", "佳北路349號對面", "115/1/1~115/12/4");
        assert!(read(vec![active.clone()]).unwrap()[0]["lat"].is_number());
        let moved = fixture("004-99", "新址", "115/12/4-116/12/4");
        let expired = fixture("006-2", "舊址", "115/1/1~115/12/3");
        let future = fixture("006-3", "新址二", "115/12/5~116/12/5");
        let result = read(vec![moved, expired, future]).unwrap();
        assert_eq!(result.len(), 1);
        assert!(result[0]["lat"].is_null());
        let extra = fixture("004-98", "佳北路349號對面", "115/1/1~115/12/31");
        let together = read(vec![extra, active.clone()]).unwrap();
        assert_eq!(together.len(), 1);
        assert!(together[0]["lat"].is_null());
        assert_eq!(together[0]["permit_periods"].as_array().unwrap().len(), 2);
        assert!(read(vec![active.clone(), active]).is_err());
        assert!(read(vec![fixture("004-99", "某處", "115/13/1~116/12/4")]).is_err());
    }
}
