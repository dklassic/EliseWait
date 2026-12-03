use crate::adapters::{time, validate_record, Import};
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::json;

const DISTRICTS: [&str; 7] = [
    "中正區",
    "七堵區",
    "暖暖區",
    "仁愛區",
    "中山區",
    "安樂區",
    "信義區",
];

#[derive(Deserialize)]
struct Stop {
    #[serde(rename = "stopId")]
    id: String,
    #[serde(rename = "清運路線名稱")]
    route: String,
    #[serde(rename = "順序")]
    sequence: u32,
    #[serde(rename = "清運點")]
    address: String,
    #[serde(rename = "經度")]
    longitude: f64,
    #[serde(rename = "緯度")]
    latitude: f64,
    #[serde(rename = "預估到達時間")]
    arrival: String,
    #[serde(rename = "預估離開時間")]
    departure: String,
    #[serde(rename = "回收日(星期幾)")]
    recycling_days: String,
}

pub fn normalize(bytes: &[u8], out: &mut Import) -> Result<()> {
    let mut csv = csv::ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(bytes);
    let mut stops = Vec::new();
    for (index, entry) in csv.deserialize::<Stop>().enumerate() {
        let stop = entry.with_context(|| format!("Keelung stop CSV row {}", index + 2))?;
        stops.push(
            stop.record()
                .with_context(|| format!("Keelung stop CSV row {}", index + 2))?,
        );
    }
    ensure!(!stops.is_empty(), "empty Keelung stop download");
    out.records.extend(stops);
    Ok(())
}

impl Stop {
    fn record(self) -> Result<serde_json::Value> {
        // The publisher starts each route label with its code and primary district.
        // One route explicitly crosses a district boundary. Prefer an explicit
        // district in the stop address over the route's district in that case.
        let end = self
            .route
            .find(|c: char| !c.is_ascii_digit() && c != '-')
            .context("missing route district")?;
        let (code, label) = self.route.split_at(end);
        let (line, run) = code.split_once('-').context("missing route code")?;
        ensure!(
            !line.is_empty() && !run.is_empty() && run.bytes().all(|b| b.is_ascii_digit()),
            "invalid route code"
        );
        let primary = DISTRICTS
            .iter()
            .find(|district| label.starts_with(**district))
            .context("unknown route district")?;
        let district = DISTRICTS
            .iter()
            .find(|district| self.address.starts_with(**district))
            .unwrap_or(primary);
        let mut record = json!({
            "id": self.id, "route_id": code, "route": self.route, "district": district,
            "sequence": self.sequence, "addr": self.address, "lat": self.latitude, "lon": self.longitude,
            "time": time(&self.arrival)?, "end_time": time(&self.departure)?
        });
        if !self.recycling_days.is_empty() {
            let mut days = Vec::new();
            for value in self.recycling_days.split(',') {
                let day = value
                    .trim()
                    .parse::<u8>()
                    .context("invalid recycling weekday")?;
                ensure!(
                    (1..=7).contains(&day) && !days.contains(&day),
                    "invalid recycling weekday"
                );
                days.push(day);
            }
            days.sort_unstable();
            record["days"] = json!({"recycling": days});
        }
        validate_record("keelung_schedule", &record)?;
        Ok(record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_stop_ids_route_codes_and_unknown_days() {
        let header = "\u{feff}stopId,清運路線名稱,順序,清運點,經度,緯度,預估到達時間,預估離開時間,回收日(星期幾)\n";
        let csv = format!("{header}abc,45-2中正區第一特獎(跨信義區),1,信義區深溪路55巷,121.76,25.12,17:05,17:07,\"6,2,4\"\ndef,45-2中正區第一特獎(跨信義區),2,新豐街,121.77,25.13,17:10,17:12,\n");
        let mut imported = Import::default();
        normalize(csv.as_bytes(), &mut imported).unwrap();
        let first = &imported.records[0];
        assert_eq!(first["id"], "abc");
        assert_eq!(first["route_id"], "45-2");
        assert_eq!(first["district"], "信義區");
        assert_eq!(first["end_time"], "17:07");
        assert_eq!(first["days"], json!({"recycling": [2, 4, 6]}));
        assert_eq!(imported.records[1]["district"], "中正區");
        assert!(imported.records[1].get("days").is_none());

        let broken = csv.replace("17:12,\n", "17:12,8\n");
        assert!(normalize(broken.as_bytes(), &mut imported).is_err());
        assert_eq!(imported.records.len(), 2);
    }
}
