use chrono::NaiveDate;
use serde_json::json;
use trash_core::visits::{site_visits, Region};

#[test]
fn reminder_site_shows_each_verified_call_and_preserves_local_materials() {
    let region: Region = serde_json::from_value(json!({
        "id": "taipei",
        "snapshots": {"schedule": {"publisher":"City", "catalog":"https://example.org", "records":[
            {"id":"morning","addr":"Depot","lat":25.0,"lon":121.0,"time":"06:00","days":{"garbage":[2]}},
            {"id":"evening","addr":"Opposite the depot","lat":25.0,"lon":121.0,"time":"18:00","days":{"food":[2],"recycling":[2]}},
            {"id":"reference","addr":"Block 9","lat":25.0,"lon":121.0,"house_reference":{},"time":"07:00","days":{"food":[2]}},
            {"id":"next-site","lat":25.01,"lon":121.0,"time":"11:00","days":{"garbage":[2]}},
            {"id":"address-only","addr":"Alley 6","district":"A","time":"12:00","days":{"food":[2]}},
            {"id":"same-address","addr":"Alley 6","district":"A","time":"14:00","days":{"recycling":[2]}},
            {"id":"other-district","addr":"Alley 6","district":"B","time":"15:00","days":{"garbage":[2]}},
            {"id":"unspecified-time","addr":"Alley 6","district":"A","days":{"food":[2]}}
        ]}}
    })).unwrap();
    let rows = &region.snapshots["schedule"].records;
    let tuesday = NaiveDate::from_ymd_opt(2026, 12, 8).unwrap();
    let depot = site_visits(&region, "schedule", &rows[0], tuesday);
    assert!(!depot.uncertain);
    assert_eq!(
        depot
            .visits
            .iter()
            .map(|call| (call.place.id.as_str(), call.start))
            .collect::<Vec<_>>(),
        [("morning", 360), ("evening", 1080)]
    );
    assert_eq!(depot.visits[1].streams, ["food", "recycling"]);
    let alley = site_visits(&region, "schedule", &rows[4], tuesday);
    assert_eq!(
        alley
            .visits
            .iter()
            .map(|call| call.place.id.as_str())
            .collect::<Vec<_>>(),
        ["address-only", "same-address"]
    );
    assert!(alley.uncertain);
    let wednesday = site_visits(&region, "schedule", &rows[0], tuesday.succ_opt().unwrap());
    assert!(wednesday.visits.is_empty());
    assert!(!wednesday.uncertain);
}
