use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const HSINCHU: &str = include_str!("../../../data/stop-locations/hsinchu-city.json");
pub const PINGTUNG: &str = include_str!("../../../data/stop-locations/pingtung.json");
pub const MIAOLI: &str = include_str!("../../../data/stop-locations/miaoli.json");
pub const KINMEN: &str = include_str!("../../../data/stop-locations/kinmen.json");
pub const CHIAYI: &str = include_str!("../../../data/stop-locations/chiayi-city.json");

#[derive(Deserialize)]
struct HouseNumberRegister {
    catalog: String,
    points: BTreeMap<String, HouseNumber>,
}

#[derive(Deserialize)]
struct HouseNumber {
    district: String,
    village: String,
    lat: f64,
    lon: f64,
    house_reference: Option<HouseReference>,
}

#[derive(Deserialize, serde::Serialize)]
struct HouseReference {
    address: String,
    pickup_side: PickupSide,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
enum PickupSide {
    Opposite,
    DiagonallyOpposite,
    Beside,
    Behind,
    InFront,
}

// The index is keyed by the complete, original published stop address. If a
// revision changes a landmark or qualifier, its old reference point falls away.
pub fn apply(rows: &mut [Value], index: &str) -> Result<()> {
    apply_register(rows, index, false)
}

// The two named Guohua St crossings have NLSC junction coordinates, independent
// of the street-side house numbers used to qualify municipal GPS observations.
pub fn apply_chiayi(rows: &mut [Value]) -> Result<()> {
    apply(rows, CHIAYI)?;
    let trip: Value = serde_json::from_str(include_str!(
        "../../../data/vehicle-reviews/chiayi-guohua.json"
    ))?;
    let stops = trip["stops"]
        .as_array()
        .context("missing Chiayi reviewed stops")?;
    for row in rows {
        if row["route_id"] != trip["route_id"] || row["source_url"] != trip["source_url"] {
            continue;
        }
        if let Some(site) = stops.iter().find(|s| {
            s["point"].is_array()
                && ["id", "sequence", "addr", "time"]
                    .iter()
                    .all(|k| row[k] == s[k])
        }) {
            row["lat"] = site["point"][0].clone();
            row["lon"] = site["point"][1].clone();
            row["district"] = trip["district"].clone();
            row["point_basis"] = "road_intersection".into();
            row["point_source_url"] = trip["sources"][0].clone();
        }
    }
    Ok(())
}

pub fn apply_in_published_districts(rows: &mut [Value], index: &str) -> Result<()> {
    apply_register(rows, index, true)
}

fn apply_register(rows: &mut [Value], index: &str, use_district: bool) -> Result<()> {
    let register: HouseNumberRegister = serde_json::from_str(index)?;
    for row in rows.iter_mut() {
        let point = row["addr"]
            .as_str()
            .filter(|_| row["visit_kind"] != "segment")
            .and_then(|addr| {
                if use_district {
                    let district = row["district"].as_str()?;
                    register
                        .points
                        .get(&format!("{district}/{addr}"))
                        .filter(|p| p.district == district)
                } else {
                    register.points.get(addr)
                }
            });
        let fields = row.as_object_mut().context("invalid house-number stop")?;
        if !use_district {
            fields.insert("district".into(), json!(""));
        }
        fields.insert("lat".into(), Value::Null);
        fields.insert("lon".into(), Value::Null);
        for key in [
            "village",
            "point_basis",
            "point_source_url",
            "house_reference",
        ] {
            fields.remove(key);
        }
        if let Some(p) = point {
            fields.insert("district".into(), json!(p.district));
            fields.insert("village".into(), json!(p.village));
            fields.insert("lat".into(), json!(p.lat));
            fields.insert("lon".into(), json!(p.lon));
            fields.insert("point_basis".into(), json!("house_number"));
            fields.insert("point_source_url".into(), json!(register.catalog));
            if let Some(reference) = &p.house_reference {
                fields.insert("house_reference".into(), json!(reference));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinmen_matches_only_the_published_township_and_reference_side() {
        let mut rows = [json!({"district":"金湖鎮", "addr":"成功48-4號後方"})];
        apply_in_published_districts(&mut rows, KINMEN).unwrap();
        assert_eq!(rows[0]["house_reference"]["address"], "成功48之4號");
        assert_eq!(rows[0]["house_reference"]["pickup_side"], "behind");
        assert!(rows[0]["lat"].is_number() && rows[0]["lon"].is_number());
        rows[0]["district"] = json!("金城鎮");
        apply_in_published_districts(&mut rows, KINMEN).unwrap();
        assert_eq!(rows[0]["district"], "金城鎮");
        assert!(rows[0]["lat"].is_null() && rows[0].get("house_reference").is_none());
    }

    #[test]
    fn chiayi_assigns_an_exact_published_address_and_removes_obsolete_pins() {
        let mut rows = [json!({"addr":"興美六路216號(定點5分鐘)"})];
        apply(&mut rows, CHIAYI).unwrap();
        assert_eq!(rows[0]["district"], "東區");
        assert_eq!(
            rows[0]["point_source_url"],
            "https://data.gov.tw/dataset/179401"
        );
        assert_eq!(rows[0]["point_basis"], "house_number");
        rows[0]["addr"] = json!("健康十三路102號斜對面");
        apply(&mut rows, CHIAYI).unwrap();
        assert_eq!(rows[0]["house_reference"]["address"], "健康十三路102號");
        assert_eq!(
            rows[0]["house_reference"]["pickup_side"],
            "diagonally_opposite"
        );
        for (address, kind) in [
            ("民生南路510巷18弄", "stop"),
            ("興美六路216號對面", "stop"),
            ("興美六路216號(定點5分鐘)", "segment"),
        ] {
            rows[0]["addr"] = json!(address);
            rows[0]["visit_kind"] = json!(kind);
            apply(&mut rows, CHIAYI).unwrap();
            assert!(rows[0]["lat"].is_null() && rows[0]["lon"].is_null());
            assert!(rows[0].get("point_basis").is_none() && rows[0].get("village").is_none());
            assert!(rows[0].get("house_reference").is_none());
            assert_eq!(rows[0]["district"], "");
        }
    }
}
