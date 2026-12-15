use chrono::{DateTime, NaiveDate};
use serde_json::{json, Value};
use trash_core::{
    fleet::Vehicle,
    stop_live::{
        new_taipei_line_observation, new_taipei_route, tainan_line_observation, LineObservation,
        RouteProgress,
    },
    visits::{Place, Region},
};

const DATE: &str = "2026-12-04";

fn epoch(time: &str) -> i64 {
    DateTime::parse_from_rfc3339(&format!("{DATE}T{time}+08:00"))
        .unwrap()
        .timestamp_millis()
}

fn region() -> Region {
    let schedule: Value = serde_json::from_str(include_str!(
        "../../../tests/fixtures/municipal-visits-new-taipei.schedule.json"
    ))
    .unwrap();
    serde_json::from_value(json!({
        "id": "new-taipei",
        "snapshots": { "schedule": {
            "records": schedule["records"], "catalog": "fixture", "publisher": "fixture"
        }},
        "live_review": {"route_relay": {"routes": ["234078"], "reviewed_weekday": 5}}
    }))
    .unwrap()
}

fn stop(region: &Region, sequence: u32) -> &Place {
    region.snapshots["schedule"]
        .records
        .iter()
        .find(|row| row.id == format!("234078-{sequence}"))
        .unwrap()
}

fn report(stop: &Place, time: &str) -> Value {
    let timestamp = format!("{DATE}T{time}+08:00");
    json!({
        "source": "new-taipei-truck-positions", "route_id": "234078",
        "retrieved_at": timestamp, "state": "reporting",
        "vehicles": [{"plate": "TEST", "lat": stop.lat, "lon": stop.lon, "observed_at": timestamp}]
    })
}

fn observe(region: &Region, sequence: u32, report: &Value, now: &str) -> Option<LineObservation> {
    new_taipei_line_observation(
        region,
        stop(region, sequence),
        DATE.parse().unwrap(),
        "general",
        &serde_json::to_vec(report).unwrap(),
        epoch(now),
    )
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn new_taipei_progress_counts_scheduled_positions() {
    let region = region();
    let mut read = report(stop(&region, 13), "12:57:00");
    read["previous_report"] = report(stop(&region, 11), "12:54:00");

    for (sequence, remaining, passed) in [(11, 0, true), (13, 0, false), (15, 2, false)] {
        let result = observe(&region, sequence, &read, "12:57:15").unwrap();
        assert_eq!(result.vehicle.id, "TEST");
        assert_eq!(
            result.progress,
            Some(RouteProgress {
                stop_id: "234078-13".into(),
                sequence: 13,
                remaining,
                passed
            })
        );
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn new_taipei_progress_requires_recent_unambiguous_forward_movement() {
    let region = region();
    let mut current = report(stop(&region, 13), "12:57:00");
    let original = report(stop(&region, 11), "12:54:00");
    let mut changed_plate = original.clone();
    changed_plate["vehicles"][0]["plate"] = json!("OTHER");
    let mut duplicate = original.clone();
    duplicate["vehicles"] = json!([original["vehicles"][0], original["vehicles"][0]]);

    for earlier in [
        Value::Null,
        changed_plate,
        duplicate,
        report(stop(&region, 14), "12:54:00"),
        report(stop(&region, 13), "12:54:00"),
        report(stop(&region, 11), "12:46:00"),
    ] {
        current["previous_report"] = earlier;
        assert!(observe(&region, 15, &current, "12:57:15")
            .unwrap()
            .progress
            .is_none());
    }

    current["previous_report"] = original;
    assert!(observe(&region, 15, &current, "13:02:00").is_none());
    let mut ambiguous = current.clone();
    ambiguous["vehicles"] = json!([current["vehicles"][0], current["vehicles"][0]]);
    let mut empty = current;
    empty["state"] = json!("unreported");
    empty["vehicles"] = json!([]);
    for read in [ambiguous, empty] {
        assert!(observe(&region, 15, &read, "12:57:15").is_none());
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn new_taipei_route_requires_reviewed_service_and_active_window() {
    let region = region();
    let date: NaiveDate = DATE.parse().unwrap();
    let target = stop(&region, 15);
    let route = |directory: &Region, date, stream, time| {
        new_taipei_route(directory, target, date, stream, epoch(time))
    };
    assert_eq!(
        route(&region, date, "garbage", "12:57:15").as_deref(),
        Some("234078")
    );
    assert!(route(&region, date, "food", "12:57:15").is_none());
    assert!(route(&region, date, "garbage", "12:29:59").is_none());
    assert!(route(&region, date, "garbage", "14:44:01").is_none());

    let mut changed = region.clone();
    let records = &mut changed.snapshots.get_mut("schedule").unwrap().records;
    let added = records
        .iter_mut()
        .find(|candidate| candidate.id == target.id)
        .unwrap();
    added
        .days
        .as_mut()
        .unwrap()
        .insert("garbage".into(), vec![2]);
    assert!(route(&changed, date, "garbage", "12:57:15").is_none());
    changed.live_review = Default::default();
    assert!(route(&changed, date, "garbage", "12:57:15").is_none());
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn tainan_progress_replays_the_reviewed_north_district_departure() {
    let source: toml::Value = toml::from_str(include_str!("../../../data/areas.toml")).unwrap();
    let area = source["area"]
        .as_array()
        .unwrap()
        .iter()
        .find(|area| area["id"].as_str() == Some("tainan"))
        .unwrap();
    let trips = area["assigned_trips"].as_array().unwrap();
    let mut assignments = trips
        .iter()
        .map(|trip| {
            let mut data = serde_json::to_value(trip).unwrap();
            for date in ["reviewed", "review_until"] {
                data[date] = json!(trip[date].as_datetime().unwrap().to_string());
            }
            data
        })
        .collect::<Vec<_>>();
    let snapshot: Value = serde_json::from_str(include_str!(
        "../../../data/snapshots/tainan-stop-schedule.json"
    ))
    .unwrap();
    let stops = snapshot["records"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["route_id"] == "北區-28")
        .collect::<Vec<_>>();
    let build_region = |assignments: &[Value]| {
        serde_json::from_value::<Region>(json!({
        "id": "tainan",
        "snapshots": {"schedule": {"records": stops, "catalog":"fixture", "publisher":"fixture"}},
        "live_review": {"assigned_trips": assignments}
    })).unwrap()
    };
    let observe = |region: &Region, reports: &[Vec<Vehicle>], now| {
        let target = region.snapshots["schedule"]
            .records
            .iter()
            .find(|row| row.id == "北區-28-10")
            .unwrap();
        tainan_line_observation(
            region,
            target,
            DATE.parse().unwrap(),
            "general",
            reports,
            300,
            epoch(now),
        )
    };

    let region = build_region(&assignments);
    let vehicle = |sequence, time| {
        let row = region.snapshots["schedule"]
            .records
            .iter()
            .find(|row| row.sequence == Some(sequence))
            .unwrap();
        Vehicle {
            id: "498-N3".into(),
            route: "976473977".into(),
            address: String::new(),
            point: row.point().unwrap(),
            observed_at_ms: epoch(time),
        }
    };
    let prior = vehicle(8, "08:08:10");
    let current = vehicle(9, "08:18:00");
    let history = vec![vec![prior.clone()], vec![current.clone()]];
    assert_eq!(
        observe(&region, &history, "08:18:00").unwrap().progress,
        Some(RouteProgress {
            stop_id: "北區-28-9".into(),
            sequence: 9,
            remaining: 1,
            passed: false
        })
    );
    assert!(observe(&region, &[vec![current.clone()]], "08:18:00")
        .unwrap()
        .progress
        .is_none());
    assert!(observe(&region, &history, "08:20:01").is_none());
    assert!(observe(
        &region,
        &[vec![prior.clone()], vec![], vec![current.clone()]],
        "08:18:00"
    )
    .unwrap()
    .progress
    .is_none());
    let removed = &mut assignments
        .iter_mut()
        .find(|trip| trip["route_id"] == "北區-28")
        .unwrap();
    removed["ordered_progress"] = json!(false);
    assert!(observe(&build_region(&assignments), &history, "08:18:00")
        .unwrap()
        .progress
        .is_none());
    let mut changed = current;
    changed.route = "changed".into();
    assert!(observe(&region, &[vec![prior], vec![changed]], "08:18:00").is_none());
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn kaohsiung_city_window_matches_a_published_run_and_expires() {
    use trash_core::stop_live::{city_estimate, city_estimate_active};

    let route = "鼓山區-三-1";
    let row = json!({"id":"visit", "route_id":route, "district":"鼓山區", "village":"光榮里",
        "responsibility":"三", "run":"1", "addr":"九如四路1400號前", "time":"16:05",
        "end_time":"16:08", "days":{"garbage":[5], "recycling":[2]}});
    let region: Region = serde_json::from_value(json!({"id":"kaohsiung",
        "snapshots":{"schedule":{"catalog":"fixture", "publisher":"fixture","records":[row]}},
        "live_review":{"arrival_routes":[route], "arrival_streams":{"鼓山區-三-1":["garbage"]},
            "estimates":{"adapter":"kaohsiung_estimates", "url":"https://example.invalid",
                "fallback_url":"https://example.invalid", "min_interval_seconds":600}}}))
    .unwrap();
    let stop = &region.snapshots["schedule"].records[0];
    let date = DATE.parse().unwrap();
    let city_row = json!({"area":"鼓山區", "village":"光榮里", "area_name":"三",
        "trips_name":"1", "caption":"九如四路1400號前", "task":"垃圾", "car_licence":"KEF-5687",
        "today_s":"16:05", "today_e":"16:08", "estime_s":"16:06", "estime_e":"16:07"});
    let select = |rows: Vec<Value>, started, now| {
        city_estimate(
            &region,
            stop,
            date,
            "garbage",
            &json!({"success":true,"errorCode":0,"data":rows}),
            epoch(started),
            epoch(now),
        )
    };

    assert!(city_estimate_active(
        &region,
        stop,
        date,
        "garbage",
        epoch("16:01:00")
    ));
    assert!(!city_estimate_active(
        &region,
        stop,
        date,
        "garbage",
        epoch("15:04:59")
    ));
    assert!(!city_estimate_active(
        &region,
        stop,
        date,
        "recycling",
        epoch("16:01:00")
    ));
    let window = select(vec![city_row.clone()], "16:01:00", "16:01:10").unwrap();
    assert_eq!(
        (
            window.start.as_str(),
            window.end.as_str(),
            window.expires_ms
        ),
        ("16:06", "16:07", epoch("16:08:00"))
    );
    assert!(select(vec![city_row.clone()], "16:01:00", "16:08:00").is_none());
    assert!(select(vec![city_row.clone()], "15:55:00", "16:05:00").is_none());
    assert!(select(
        vec![city_row.clone(), city_row.clone()],
        "16:01:00",
        "16:01:10"
    )
    .is_none());
    let mut wrong_day = city_row.clone();
    wrong_day["task"] = json!("資收");
    assert!(select(vec![city_row, wrong_day], "16:01:00", "16:01:10").is_none());
}

fn gushan_stops() -> Vec<Value> {
    let snapshot: Value = serde_json::from_str(include_str!(
        "../../../data/snapshots/kaohsiung-gushan-stop-schedule.json"
    ))
    .unwrap();
    let mut rows = snapshot["records"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["route_id"] == "鼓山區-三-1")
        .cloned()
        .collect::<Vec<_>>();
    rows.sort_by_key(|row| row["sequence"].as_u64());
    rows
}

fn gushan_input(records: &[Value], models: Vec<Value>) -> Region {
    serde_json::from_value(json!({
        "id":"kaohsiung",
        "snapshots":{"schedule":{"catalog":"fixture","publisher":"fixture","records":records}},
        "fleet":{"adapter":"kaohsiung_positions","url":"https://example.invalid","fallback_url":"https://example.invalid","min_interval_seconds":60},
        "live_review":{"arrival_routes":["鼓山區-三-1"], "arrival_models":models,
            "estimates":{"adapter":"kaohsiung_estimates","url":"https://example.invalid",
                "fallback_url":"https://example.invalid","min_interval_seconds":600}}
    })).unwrap()
}

fn gushan_reports(records: &[Value]) -> Vec<Value> {
    records.iter().map(|row| json!({
        "area":row["district"], "area_name":row["responsibility"], "trips_name":row["run"],
        "village":row["village"], "caption":row["addr"], "task":"垃圾", "car_licence":"KEF-5687",
        "today_s":row["time"], "today_e":row["end_time"], "estime_s":row["time"], "estime_e":row["end_time"]
    })).collect()
}

fn gushan_fixes(group: &str) -> Vec<Vehicle> {
    use trash_core::boundaries::Point;
    let positions: Value = serde_json::from_str(include_str!(
        "../../../tests/fixtures/gushan-positions.json"
    ))
    .unwrap();
    positions[group]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| Vehicle {
            id: "KEF-5687".into(),
            route: "4081435892".into(),
            address: row[3].as_str().unwrap().into(),
            point: Point {
                lat: row[1].as_f64().unwrap(),
                lon: row[2].as_f64().unwrap(),
            },
            observed_at_ms: epoch(&format!("16:{:02}:00", row[0].as_u64().unwrap())),
        })
        .collect()
}

fn gushan_replay(
    region: &Region,
    selected: usize,
    rows: &[Value],
    fixes: &[Vehicle],
    now: i64,
    response_date: Option<&str>,
    response_age: Option<&str>,
) -> Option<trash_core::stop_live::CityAssessment> {
    use trash_core::stop_live::{CityReceipt, CitySnapshot};
    let snapshot = CitySnapshot::new(
        &json!({"success":true,"errorCode":0,"data":rows}),
        CityReceipt {
            started: now - 500,
            received: now,
            response_date: response_date.map(str::to_owned),
            response_age: response_age.map(str::to_owned),
        },
    )?;
    snapshot.assess(
        region,
        &region.snapshots["schedule"].records[selected],
        DATE.parse().unwrap(),
        "garbage",
        &fixes
            .iter()
            .cloned()
            .map(|fix| vec![fix])
            .collect::<Vec<_>>(),
        now,
    )
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn kaohsiung_replays_published_gushan_departures_and_bridged_progress() {
    let stops = gushan_stops();
    let region = gushan_input(&stops, vec![]);
    let rows = gushan_reports(&stops);
    let departure = gushan_fixes("departure");
    for end in 2..=4 {
        let fixes = &departure[..end];
        let actual = gushan_replay(
            &region,
            8,
            &rows,
            fixes,
            fixes.last().unwrap().observed_at_ms + 17000,
            Some("Fri, 04 Dec 2026 08:07:00 GMT"),
            Some("1"),
        )
        .unwrap();
        let seen = actual.observation.unwrap();
        assert_eq!(actual.previous_stop.as_deref(), stops[0]["addr"].as_str());
        assert_eq!(
            seen.vehicle.observed_at_ms,
            fixes.last().unwrap().observed_at_ms
        );
        assert!(seen.progress.is_none());
    }
    let replay = |rows: &[Value], fixes: &[Vehicle]| {
        gushan_replay(
            &region,
            8,
            rows,
            fixes,
            fixes.last().unwrap().observed_at_ms + 17000,
            None,
            None,
        )
        .unwrap()
    };
    assert!(replay(&rows, &departure).observation.is_none());

    let bridge = gushan_fixes("bridge");
    assert!(replay(&rows, &bridge[..2]).observation.is_none());
    assert_eq!(
        replay(&rows, &bridge).observation.unwrap().progress,
        Some(RouteProgress {
            stop_id: stops[3]["id"].as_str().unwrap().into(),
            sequence: 4,
            remaining: 5,
            passed: false
        })
    );
    use trash_core::stop_live::AssignmentIssue;
    let mut duplicate = rows.clone();
    duplicate.push(rows[8].clone());
    let ambiguous = replay(&duplicate, &bridge);
    assert_eq!(ambiguous.assignment_issue, Some(AssignmentIssue::Ambiguous));
    assert!(ambiguous.estimate.is_none() && ambiguous.observation.is_none());
    let mut missing = rows.clone();
    missing.remove(8);
    let unassigned = replay(&missing, &bridge);
    assert_eq!(
        unassigned.assignment_issue,
        Some(AssignmentIssue::Unassigned)
    );
    assert!(unassigned.estimate.is_none() && unassigned.observation.is_none());
    let mut conflicting = rows.clone();
    conflicting.push(
        json!({"area":"鳳山區", "area_name":"三", "trips_name":"2", "task":"垃圾",
        "car_licence":"KEF-5687", "today_s":"16:05", "today_e":"16:25"}),
    );
    assert!(replay(&conflicting, &bridge).observation.is_none());
    let mut relabelled = bridge.clone();
    relabelled[1].address = "高雄市鼓山區 九如四路".into();
    assert!(replay(&rows, &relabelled)
        .observation
        .unwrap()
        .progress
        .is_none());
    let mut corrected = bridge.clone();
    corrected.push(Vehicle {
        address: "changed".into(),
        ..bridge[2].clone()
    });
    assert!(replay(&rows, &corrected).observation.is_none());
    for (date, age) in [
        (Some("Thu, 03 Dec 2026 08:16:00 GMT"), None),
        (None, Some("600")),
    ] {
        assert!(gushan_replay(&region, 8, &rows, &bridge, epoch("16:17:15"), date, age).is_none());
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn kaohsiung_model_requires_a_qualified_dwell_without_an_usable_city_estimate() {
    let stops = gushan_stops();
    let signature = serde_json::to_string(
        &stops
            .iter()
            .map(|row| {
                json!([
                    row["id"],
                    row["sequence"],
                    row["time"],
                    row["end_time"],
                    row["lat"],
                    row["lon"],
                    row["days"]["garbage"]
                ])
            })
            .collect::<Vec<_>>(),
    )
    .unwrap();
    let model = json!({"version":1, "area":"kaohsiung", "route":"鼓山區-三-1", "stream":"garbage",
        "evaluated_through":"2026-12-03", "valid_through":"2026-12-06", "signature":signature,
        "bands":{"5–10":{"low":-1,"high":1,"pairs":[[stops[3]["id"], stops[5]["id"]]]}}});
    let region = gushan_input(&stops, vec![model]);
    let rows = gushan_reports(&stops);
    let mut missing = rows.clone();
    missing[5]["estime_s"] = json!("");
    missing[5]["estime_e"] = json!("");
    let mut bridged = gushan_fixes("bridge");
    bridged.push(Vehicle {
        observed_at_ms: epoch("16:18:00"),
        ..bridged[2].clone()
    });
    let direct = vec![bridged[0].clone(), bridged[2].clone(), bridged[3].clone()];
    let replay = |rows: &[Value], trail: &[Vehicle]| {
        gushan_replay(
            &region,
            5,
            rows,
            trail,
            trail.last().unwrap().observed_at_ms,
            None,
            None,
        )
        .unwrap()
    };
    assert!(replay(&rows, &direct).prediction.is_none());
    assert!(replay(&missing, &direct[..2]).prediction.is_none());
    assert!(replay(&missing, &direct).prediction.is_some());
    assert!(replay(&missing, &bridged).prediction.is_none());
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn chiayi_replays_reviewed_crossings_and_rejects_conflicting_history() {
    use trash_core::{
        boundaries::Point,
        stop_live::{chiayi_sighting, CrossingPosition},
    };
    let trip: Value = serde_json::from_str(include_str!(
        "../../../data/vehicle-reviews/chiayi-guohua.json"
    ))
    .unwrap();
    let evidence: Value =
        serde_json::from_str(include_str!("../../../data/truck-coverage-evidence.json")).unwrap();
    let samples = evidence
        .as_object()
        .unwrap()
        .values()
        .filter_map(|section| section["chiayi-city"].as_array())
        .flatten()
        .find(|record| record["kind"] == "field_street_motion")
        .unwrap();
    let schedule: Value = serde_json::from_str(include_str!(
        "../../../data/snapshots/chiayi-city-reviewed-stop-schedule.json"
    ))
    .unwrap();
    let region: Region = serde_json::from_value(json!({
        "id":"chiayi-city",
        "snapshots":{"schedule":{"records":schedule["records"],"catalog":"fixture","publisher":"fixture"}},
        "live_review":{"chiayi_street_trip":trip}
    })).unwrap();
    let target_id = trip["stops"][2]["id"].as_str().unwrap();
    let target = region.snapshots["schedule"]
        .records
        .iter()
        .find(|row| row.id == target_id)
        .unwrap();
    let reports = samples["samples"]
        .as_array()
        .unwrap()
        .iter()
        .map(|sample| {
            vec![Vehicle {
                id: samples["plate"].as_str().unwrap().into(),
                route: samples["service"].as_str().unwrap().into(),
                address: sample["caption"].as_str().unwrap().into(),
                point: Point {
                    lat: sample["lat"].as_f64().unwrap(),
                    lon: sample["lon"].as_f64().unwrap(),
                },
                observed_at_ms: epoch(sample["when"].as_str().unwrap()),
            }]
        })
        .collect::<Vec<_>>();
    let now = |index: usize| {
        DateTime::parse_from_rfc3339(samples["samples"][index]["received"].as_str().unwrap())
            .unwrap()
            .timestamp_millis()
    };
    let replay = |history: &[Vec<Vehicle>], index| {
        chiayi_sighting(
            &region,
            target,
            DATE.parse().unwrap(),
            "",
            history,
            now(index),
        )
    };
    for i in 0..3 {
        let state = replay(&reports[..=i], i).unwrap();
        assert_eq!(state.crossing, Some(CrossingPosition::North));
        assert_eq!(state.southbound, i > 0);
    }
    assert!(replay(&reports[..=3], 3).is_none());
    let mut conflict = reports[..2].to_vec();
    let mut competing = reports[1][0].clone();
    competing.id = "different".into();
    conflict[1].push(competing);
    assert!(replay(&conflict, 1).is_none());
    conflict.push(reports[1].clone());
    assert!(replay(&conflict, 1).is_none());
    let mut wrong_source = target.clone();
    wrong_source.point_source_url = None;
    assert!(chiayi_sighting(
        &region,
        &wrong_source,
        DATE.parse().unwrap(),
        "garbage",
        &reports[..2],
        now(1)
    )
    .is_none());
}
