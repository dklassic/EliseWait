use serde_json::json;
use trash_core::fleet::{is_fresh, observations};

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn municipal_feeds_keep_observation_and_retrieval_separate() {
    let now = 1796361600000i64;
    let local = "2026-12-04 13:20:00";
    let standard =
        json!({"car":"ABC-123","linid":"31","location":"Stop","x":"121.5","y":"25.0","time":local});
    let wrapper = json!({"success":true,"errorCode":0,"data":[standard]});
    for adapter in ["tainan_positions", "kaohsiung_positions"] {
        let report = observations(&wrapper, adapter, 300, now).unwrap();
        assert_eq!(report.observed.len() + report.stale.len(), 1);
        assert_eq!(report.received_at_ms, now);
        assert!(report.publisher_retrieved_ms.is_none());
    }
    let taichung = json!([{"car":"AAA","lineid":"T","X":120.6,"Y":24.1,"time":"20261204T132000"}]);
    assert_eq!(
        observations(&taichung, "taichung_positions", 600, now)
            .unwrap()
            .stale
            .len()
            + observations(&taichung, "taichung_positions", 600, now)
                .unwrap()
                .observed
                .len(),
        1
    );
    let chiayi =
        json!([{"CarNo":"ABC","CarName":"1","car_x":"23.49","car_y":"120.45","LastUpdate":local}]);
    let positions = observations(&chiayi, "chiayi_city_positions", 300, now).unwrap();
    let fix = positions
        .observed
        .first()
        .or_else(|| positions.stale.first())
        .unwrap();
    assert_eq!(fix.point.lat, 23.49);
    assert_eq!(fix.point.lon, 120.45);
    let fix_json =
        json!({"id":"X","route":"34","lat":25,"lon":121.5,"address":"Stop","when":now-30_000});
    for (adapter, source) in [
        ("new_taipei_positions", "new-taipei-truck-positions"),
        ("chiayi_city_positions", "chiayi-city-truck-positions"),
    ] {
        let relay =
            json!({"source":source,"retrieved_at":"2026-12-04T05:20:04Z","vehicles":[fix_json]});
        let report = observations(&relay, adapter, 300, now).unwrap();
        assert_eq!(report.observed.len(), 1);
        assert!(report.publisher_retrieved_ms.is_some());
        assert_ne!(report.observed[0].observed_at_ms, report.received_at_ms);
    }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn conflicting_fixes_are_not_marked_observed_and_old_or_future_fixes_are_stale() {
    let now = 1796361600000i64;
    let payload = json!({"source":"new-taipei-truck-positions","vehicles":[
        {"id":"A","where":"identifier","route":"12","lat":25,"lon":121.5,"when":now-30_000},
        {"id":"A","route":"12","lat":25,"lon":121.6,"when":now-30_000},
        {"id":"B","route":"12","lat":25,"lon":121.5,"when":now-601_000},
        {"id":"C","route":"12","lat":25,"lon":121.5,"when":now+60_001}
    ]});
    let report = observations(&payload, "new_taipei_positions", 300, now).unwrap();
    assert_eq!(report.ambiguous, 1);
    assert!(report.observed.is_empty());
    assert_eq!(report.stale.len(), 2);
    assert!(is_fresh(now - 600_000, 300, now));
    assert!(observations(&json!({"error":"Quota"}), "new_taipei_positions", 300, now).is_err());
    assert!(observations(
        &json!({"source":"new-taipei-truck-positions","vehicles":[]}),
        "new_taipei_positions",
        300,
        now
    )
    .unwrap()
    .observed
    .is_empty());
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn foreground_sources_throttle_reopens_timeouts_and_publisher_retries() {
    use trash_core::fleet::PollCadence;
    let mut polling = PollCadence::default();
    let source = "fixture";
    let unrelated = "fixture-2";
    let open =
        |polling: &mut PollCadence, source: &str, now| polling.reserve(source.into(), 60, now);
    assert_eq!(open(&mut polling, source, 1000), 0);
    assert_eq!(open(&mut polling, source, 1001), 59999);
    assert_eq!(open(&mut polling, unrelated, 1001), 0);
    polling.finish(source, 60, 21000, 0, false, None);
    assert_eq!(open(&mut polling, source, 22000), 119000);
    assert_eq!(open(&mut polling, source, 141000), 0);
    polling.finish(source, 60, 143000, 0, false, Some("900"));
    assert_eq!(open(&mut polling, source, 144000), 899000);
    assert_eq!(open(&mut polling, source, 1043000), 0);
    polling.finish(source, 60, 1043200, 0, true, None);
    assert_eq!(open(&mut polling, source, 1103000), 0);
    polling.finish(
        source,
        60,
        1103100,
        0,
        false,
        Some("Thu, 01 Jan 1970 00:06:00 GMT"),
    );
    assert_eq!(open(&mut polling, source, 1103200), 359900);
    assert_eq!(open(&mut polling, source, 1463100), 0);
    polling.finish(source, 60, 1463100, 0, false, None);
    assert_eq!(open(&mut polling, source, 1463100), 240000);
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn each_wire_format_distinguishes_conflicts_stale_and_empty_service() {
    use chrono::DateTime;
    let now = DateTime::parse_from_rfc3339("2026-12-04T13:20:00+08:00")
        .unwrap()
        .timestamp_millis();
    for adapter in [
        "new_taipei_positions",
        "chiayi_city_positions",
        "tainan_positions",
        "taichung_positions",
        "kaohsiung_positions",
    ] {
        let row = |plate, lon, old| {
            let label = if old {
                "2026-12-04 13:09:59"
            } else {
                "2026-12-04 13:19:30"
            };
            let when = now - if old { 601_000 } else { 30_000 };
            match adapter {
                "new_taipei_positions" | "chiayi_city_positions" => {
                    json!({"id":plate,"route":"1","lat":25,"lon":lon,"when":when})
                }
                "taichung_positions" => {
                    json!({"car":plate,"lineid":"1","Y":25,"X":lon,"time":label})
                }
                _ => json!({"car":plate,"linid":"1","y":25,"x":lon,"time":label}),
            }
        };
        let wrap = |rows: Vec<_>| match adapter {
            "new_taipei_positions" => {
                json!({"source":"new-taipei-truck-positions","vehicles":rows})
            }
            "chiayi_city_positions" => {
                json!({"source":"chiayi-city-truck-positions","vehicles":rows})
            }
            "taichung_positions" => json!(rows),
            _ => json!({"success":true,"errorCode":0,"data":rows}),
        };
        let payload = wrap(vec![
            row("A", 121.50, false),
            row("A", 121.51, false),
            row("B", 121.52, true),
        ]);
        let report = observations(&payload, adapter, 300, now).unwrap();
        assert!(report.observed.is_empty(), "{adapter}");
        assert_eq!(report.ambiguous, 1, "{adapter}");
        assert_eq!(report.stale[0].id, "B", "{adapter}");
        let empty = observations(&wrap(vec![]), adapter, 300, now).unwrap();
        assert!(
            empty.observed.is_empty() && empty.stale.is_empty() && empty.ambiguous == 0,
            "{adapter}"
        );
    }
}
