// The municipal operator publishes actual pickup coordinates with its versioned timetable.
use anyhow::{ensure, Context, Result};
use serde_json::Value;
use std::collections::BTreeSet;

pub fn validate(rows: &[Value]) -> Result<()> {
    let index: Value =
        serde_json::from_str(include_str!("../../../data/stop-locations/taoyuan.json"))?;
    let routes = index["routes"]
        .as_object()
        .context("missing Taoyuan route register")?;
    let mut matched = BTreeSet::new();
    for row in rows {
        let route_id = row["route_id"]
            .as_str()
            .context("missing Taoyuan route id")?;
        let Some(route) = routes.get(route_id) else {
            ensure!(
                row["lat"].is_null()
                    && row["lon"].is_null()
                    && row["point_basis"].is_null()
                    && row["point_source_url"].is_null(),
                "unregistered municipal coordinates on {route_id}"
            );
            continue;
        };
        let id = row["id"].as_str().context("missing Taoyuan stop id")?;
        let point = route["points"]
            .get(id)
            .context("missing Taoyuan city stop")?;
        ensure!(
            row["district"] == route["district"]
                && row["route"] == route["route"]
                && ["sequence", "addr", "time", "lat", "lon"]
                    .iter()
                    .all(|&k| row[k] == point[k])
                && point["garbage_days"] == row["days"]["garbage"]
                && row["point_basis"] == "operator_stop"
                && row["point_source_url"] == index["catalog"]
                && row["lat"].is_number()
                && row["lon"].is_number()
                && matched.insert(id),
            "municipal stop and published timetable differ at {id}"
        );
    }
    let mut expected = 0;
    for route in routes.values() {
        expected += route["points"]
            .as_object()
            .context("invalid Taoyuan stop register")?
            .len();
    }
    ensure!(
        matched.len() == expected,
        "missing reviewed Taoyuan city stops"
    );
    Ok(())
}
