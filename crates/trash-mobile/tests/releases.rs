use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use tempfile::tempdir;
use trash_mobile::{Context, Coordinates, EditionError, NearbyRequest, Release, SavedStop};

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn pack(bytes: &[u8], dependencies: &[&str]) -> Value {
    let digest = sha(bytes);
    json!({"url": format!("packs/{digest}.json"), "bytes": bytes.len(), "sha256": digest, "dependencies": dependencies})
}

fn inspect(
    path: &str,
    revision: &str,
    major: u32,
    sorting: &[u8],
    region: &[u8],
) -> Result<std::sync::Arc<Release>, EditionError> {
    let body = json!({
        "source_revision": revision, "schema": {"major": major, "minor": 0},
        "reader_capabilities": ["sorting-v1", "regions-v1"],
        "packs": {"sorting": pack(sorting, &[]), "region-taipei": pack(region, &["sorting"])}
    })
    .to_string();
    let id = sha(body.as_bytes());
    let data = format!("{},\"id\":\"{}\"}}", &body[..body.len() - 1], id);
    Release::inspect(path.into(), id, data.into_bytes())
}

#[test]
fn manifest_identity_covers_the_published_body() {
    let directory = tempdir().unwrap();
    let path = directory.path().to_str().unwrap();
    let body = json!({
        "schema": {"major": 1, "minor": 0},
        "source_revision": "fixture-original",
        "reader_capabilities": ["sorting-v1"],
        "packs": {"sorting": pack(b"test", &[])},
    })
    .to_string();
    let id = sha(body.as_bytes());
    let wire = format!("{},\"id\":\"{}\"}}", &body[..body.len() - 1], id);
    assert_eq!(
        Release::inspect(path.into(), id.clone(), wire.as_bytes().to_vec())
            .unwrap()
            .id(),
        id
    );
    assert!(matches!(
        Release::inspect(
            path.into(),
            id,
            wire.replace("fixture-original", "fixture-modified")
                .into_bytes()
        ),
        Err(EditionError::IncompatibleData)
    ));
}

#[test]
fn home_preview_uses_the_saved_point_only_in_its_municipality() {
    let directory = tempdir().unwrap();
    let sorting = b"sorting";
    let stops = |area: &str, rows: Value| {
        json!({"id": area, "snapshots": {"schedule": {
            "catalog": "https://example.invalid/schedule", "publisher": "Fixture", "records": rows
        }}})
        .to_string()
        .into_bytes()
    };
    let taipei = stops(
        "taipei",
        json!([
            {"id":"near-home","addr":"Near home","time":"19:30","service_days":[5],"lat":25.034,"lon":121.564},
            {"id":"saved-stop","addr":"Saved stop","time":"19:45","service_days":[5]}
        ]),
    );
    let new_taipei = stops(
        "new-taipei",
        json!([
            {"id":"local-address","addr":"Local address","time":"20:00","service_days":[5]}
        ]),
    );
    let mut taipei_pack = pack(&taipei, &["sorting"]);
    taipei_pack["bounds"] = json!([[25.03, 121.56, 25.04, 121.57]]);
    let body = json!({
        "schema":{"major":1,"minor":0}, "source_revision":"home-preview",
        "reader_capabilities":["sorting-v1","regions-v1"],
        "packs":{"sorting":pack(sorting, &[]),"region-taipei":taipei_pack,
            "region-new-taipei":pack(&new_taipei, &["sorting"])}
    })
    .to_string();
    let id = sha(body.as_bytes());
    let wire = format!("{},\"id\":\"{}\"}}", &body[..body.len() - 1], id);
    let release = Release::inspect(
        directory.path().to_str().unwrap().into(),
        id,
        wire.into_bytes(),
    )
    .unwrap();
    assert_eq!(
        release.nearby_region_ids("new-taipei".into(), None, vec![]),
        ["new-taipei"]
    );
    assert_eq!(
        release.nearby_region_ids(
            "new-taipei".into(),
            Some(Coordinates {
                lat: 25.034,
                lon: 121.564
            }),
            vec![]
        ),
        ["new-taipei", "taipei"]
    );
    release
        .install_pack("sorting".into(), sorting.to_vec())
        .unwrap();
    release
        .install_pack("region-taipei".into(), taipei)
        .unwrap();
    release
        .install_pack("region-new-taipei".into(), new_taipei)
        .unwrap();

    let preview = |area: &str, municipality: Option<&str>| {
        let result = release
            .home_preview(
                NearbyRequest {
                    context: Context {
                        area: area.into(),
                        district: None,
                        village: None,
                        date: "2026-12-04".into(),
                    },
                    now_minute: 0,
                    home: Some(Coordinates {
                        lat: 25.033964,
                        lon: 121.564472,
                    }),
                    radius: 6400.0,
                    saved: vec![SavedStop {
                        area: "taipei".into(),
                        id: "saved-stop".into(),
                    }],
                },
                municipality.map(str::to_owned),
            )
            .unwrap();
        result
            .preview_indexes
            .into_iter()
            .map(|index| result.visits[index as usize].place.id.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        preview("taipei", Some("taipei")),
        ["saved-stop", "near-home"]
    );
    assert_eq!(
        preview("new-taipei", Some("taipei")),
        ["saved-stop", "local-address"]
    );
    assert_eq!(preview("new-taipei", None), ["saved-stop", "local-address"]);
}

#[test]
#[ignore = "run against published data in ELISE_EDITION_DIR"]
fn cached_route_shape_keeps_its_timetable_edition() {
    let cache = tempdir().unwrap();
    let store = cache.path().to_str().unwrap();
    let root = std::path::PathBuf::from(std::env::var("ELISE_EDITION_DIR").unwrap());
    let pointer =
        trash_mobile::edition_references(fs::read(root.join("current.json")).unwrap()).unwrap();
    let published: Value =
        serde_json::from_slice(&fs::read(root.join(&pointer[0].url)).unwrap()).unwrap();
    let sorting =
        fs::read(root.join(published["packs"]["sorting"]["url"].as_str().unwrap())).unwrap();
    let make_edition = |revision: &str, longitude: f64| {
        let shape = json!({"geometry": {"type": "MultiLineString", "coordinates": [[[longitude, 25.01], [121.55, 25.02]]]}})
            .to_string().into_bytes();
        let shape_id = format!("street-shape-{}", sha(&shape));
        let source = format!("https://example.test/{revision}");
        let region = json!({"id":"taipei", "snapshots":{"schedule":{
            "catalog":source, "publisher":"Fixture", "records":[], "street_shapes":[{
                "asset":shape_id, "route":"fixture-route", "stream":"garbage", "run":"", "weekdays":[5],
                "valid_from":"2026-12-01", "valid_through":"2026-12-31", "source_url":source,
                "license_url":"https://example.test/license", "attribution":"Fixture publisher"
            }]
        }}}).to_string().into_bytes();
        let body = json!({"schema":{"major":1,"minor":0}, "source_revision":revision,
            "reader_capabilities":["sorting-v1","regions-v1"], "packs":{
                "sorting":pack(&sorting, &[]), "region-taipei":pack(&region, &["sorting"]),
                (shape_id.clone()):pack(&shape, &["region-taipei"])
            }
        })
        .to_string();
        let id = sha(body.as_bytes());
        let manifest = format!("{},\"id\":\"{id}\"}}", &body[..body.len() - 1]);
        (
            Release::inspect(store.into(), id, manifest.into_bytes()).unwrap(),
            region,
            shape_id,
            shape,
            source,
        )
    };
    let (previous, old_region, old_asset, old_shape, old_source) = make_edition("before", 121.52);
    let (next, new_region, new_asset, new_shape, new_source) = make_edition("after", 121.53);
    previous.install_pack("sorting".into(), sorting).unwrap();
    previous
        .install_pack("region-taipei".into(), old_region)
        .unwrap();
    previous.activate_for_region("taipei".into()).unwrap();
    next.activate().unwrap();

    let open_shape = |directory: &trash_mobile::RegionalDirectory| {
        directory.official_route_path(
            "fixture-route".into(),
            "2026-12-04".into(),
            "general".into(),
        )
    };
    let active = Release::active(store.into()).unwrap();
    let fallback = active.region("taipei".into()).unwrap();
    assert_eq!(fallback.edition_id(), previous.id());
    assert!(matches!(
        open_shape(&fallback),
        Err(EditionError::MissingData)
    ));
    let pinned = fallback.edition_release();
    assert!(pinned.pack(new_asset.clone()).is_none());
    pinned.install_pack(old_asset, old_shape).unwrap();
    let path = open_shape(&fallback).unwrap();
    assert!(path.official);
    assert_eq!(path.source_url, old_source);
    assert_eq!(
        path.license_url.as_deref(),
        Some("https://example.test/license")
    );
    assert_eq!(path.segments[0][0].lon, 121.52);
    assert_eq!(Release::active(store.into()).unwrap().id(), next.id());

    next.install_pack("region-taipei".into(), new_region)
        .unwrap();
    next.install_pack(new_asset, new_shape).unwrap();
    next.activate_for_region("taipei".into()).unwrap();
    let current = Release::active(store.into())
        .unwrap()
        .region("taipei".into())
        .unwrap();
    assert_eq!(open_shape(&current).unwrap().source_url, new_source);
    assert_eq!(open_shape(&current).unwrap().segments[0][0].lon, 121.53);
    assert_eq!(open_shape(&fallback).unwrap().segments[0][0].lon, 121.52);
}

#[test]
#[ignore = "run against published data in ELISE_EDITION_DIR"]
fn switches_revision_without_damaging_previous_on_failure() {
    let directory = tempdir().unwrap();
    let path = directory.path().to_str().unwrap();
    let release = std::path::PathBuf::from(std::env::var("ELISE_EDITION_DIR").unwrap());
    let read =
        |file| serde_json::from_slice::<Value>(&fs::read(release.join(file)).unwrap()).unwrap();
    let pointer = read("current.json");
    let manifest = read(pointer["editions"][0]["url"].as_str().unwrap());
    let sorting =
        fs::read(release.join(manifest["packs"]["sorting"]["url"].as_str().unwrap())).unwrap();
    let region =
        fs::read(release.join(manifest["packs"]["region-taipei"]["url"].as_str().unwrap()))
            .unwrap();
    let previous = inspect(path, "first", 1, &sorting, &region).unwrap();
    let first = previous.id();
    assert!(matches!(
        previous.install_pack("region-taipei".into(), region.clone()),
        Err(EditionError::MissingData)
    ));
    previous
        .install_pack("sorting".into(), sorting.clone())
        .unwrap();
    previous
        .install_pack("region-taipei".into(), region.clone())
        .unwrap();
    let opened = previous.activate_for_region("taipei".into()).unwrap();
    assert_eq!(
        opened
            .agenda(Context {
                area: "taipei".into(),
                date: "2026-02-17".into(),
                district: None,
                village: None
            })
            .unwrap()[0]
            .status,
        "suspended"
    );
    let region_before = previous.region("taipei".into()).unwrap();
    assert_eq!(region_before.area(), "taipei");
    assert_eq!(region_before.edition_id(), first);
    assert!(region_before
        .bulky()
        .unwrap()
        .unwrap()
        .channels
        .iter()
        .any(|channel| channel.kind == "phone"));
    let mut new_region: Value = serde_json::from_slice(&region).unwrap();
    let stop = new_region["snapshots"]["schedule"]["records"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let old_time = new_region["snapshots"]["schedule"]["records"][0]["time"].clone();
    let names = previous.saved_stop_names(vec![
        SavedStop {
            area: "taipei".into(),
            id: stop.clone(),
        },
        SavedStop {
            area: "taipei".into(),
            id: "missing-fixture-stop".into(),
        },
    ]);
    let old_place = region_before
        .place("schedule".into(), stop.clone())
        .unwrap();
    assert!(!old_place.address.is_empty());
    assert_eq!(names.len(), 1);
    assert_eq!(
        names.get(&format!("taipei:{stop}")),
        Some(&old_place.address)
    );
    new_region["snapshots"]["schedule"]["records"][0]["time"] = json!("00:32");
    let updated_timestamp = "2026-12-04T17:00:00+08:00";
    new_region["snapshots"]["schedule"]["retrieved_at"] = json!(updated_timestamp);
    let new_region = serde_json::to_vec(&new_region).unwrap();
    assert!(matches!(
        inspect(path, "later", 2, &sorting, &new_region),
        Err(EditionError::IncompatibleData)
    ));
    let next = inspect(path, "later", 1, &sorting, &new_region).unwrap();
    let later = next.id();
    assert!(matches!(
        next.install_pack("region-taipei".into(), region),
        Err(EditionError::DamagedPack)
    ));
    let fallback = next.region("taipei".into()).unwrap();
    assert_eq!(fallback.source_revision(), "first");
    assert_eq!(
        fallback.schedule_retrieved_at(),
        region_before.schedule_retrieved_at()
    );
    assert_eq!(
        next.saved_stop_names(vec![SavedStop {
            area: "taipei".into(),
            id: stop.clone(),
        }])
        .get(&format!("taipei:{stop}")),
        Some(&old_place.address)
    );
    assert_eq!(Release::active(path.into()).unwrap().id(), first);
    next.install_pack("region-taipei".into(), new_region)
        .unwrap();
    let marker = directory.path().join("region-taipei.json");
    fs::remove_file(&marker).unwrap();
    fs::create_dir(&marker).unwrap();
    assert!(matches!(
        next.activate_for_region("taipei".into()),
        Err(EditionError::StorageUnavailable)
    ));
    assert_eq!(Release::active(path.into()).unwrap().id(), first);
    assert_eq!(
        Release::active(path.into())
            .unwrap()
            .region("taipei".into())
            .unwrap()
            .source_revision(),
        "first"
    );
    fs::remove_dir(marker).unwrap();
    next.activate_for_region("taipei".into()).unwrap();
    let active = Release::active(path.into()).unwrap();
    assert_eq!(active.id(), later);
    assert_eq!(active.region("taipei".into()).unwrap().edition_id(), later);
    assert_eq!(
        active
            .region("taipei".into())
            .unwrap()
            .schedule_retrieved_at()
            .as_deref(),
        Some(updated_timestamp)
    );
    assert_eq!(
        active
            .region("taipei".into())
            .unwrap()
            .place("schedule".into(), stop.clone())
            .unwrap()
            .time
            .as_deref(),
        Some("00:32")
    );
    assert_eq!(
        json!(region_before.place("schedule".into(), stop).unwrap().time),
        old_time
    );
    previous.activate_for_region("taipei".into()).unwrap();
    assert_eq!(Release::active(path.into()).unwrap().id(), first);
}

#[test]
#[ignore = "run against published data in ELISE_EDITION_DIR"]
fn all_published_regions_are_readable_and_taipei_home_matches_browser_reference() {
    let directory = tempdir().unwrap();
    let root = std::path::PathBuf::from(std::env::var("ELISE_EDITION_DIR").unwrap());
    let pointer =
        trash_mobile::edition_references(fs::read(root.join("current.json")).unwrap()).unwrap();
    let release = Release::inspect(
        directory.path().to_str().unwrap().into(),
        pointer[0].id.clone(),
        fs::read(root.join(&pointer[0].url)).unwrap(),
    )
    .unwrap();
    let install = |key: &str| {
        let descriptor = release.pack(key.into()).unwrap();
        release
            .install_pack(key.into(), fs::read(root.join(descriptor.url)).unwrap())
            .unwrap();
    };
    install("sorting");
    install("boundaries");
    let edition = release.sorting().unwrap();
    let sorting_pack: Value = serde_json::from_slice(
        &fs::read(root.join(release.pack("sorting".into()).unwrap().url)).unwrap(),
    )
    .unwrap();
    let guide = &sorting_pack["guide"];
    let new_taipei = guide["areas"]
        .as_array()
        .unwrap()
        .iter()
        .find(|area| area["id"] == "new-taipei")
        .unwrap();
    let local_recycling = edition
        .place_directory_fallback("new-taipei".into(), "clothing_bins".into())
        .unwrap();
    assert_eq!(
        Some(local_recycling.url.as_str()),
        new_taipei["clothing_bins_url"].as_str()
    );
    let national_recycling = edition
        .place_directory_fallback("chiayi-city".into(), "clothing_bins".into())
        .unwrap();
    assert_eq!(
        Some(national_recycling.url.as_str()),
        guide["clothing_bins"]["source_url"].as_str()
    );
    let local_waste = edition
        .place_directory_fallback("new-taipei".into(), "bins".into())
        .unwrap();
    assert_eq!(
        Some(local_waste.url.as_str()),
        new_taipei["tracker_url"].as_str()
    );

    let mut legacy_guide = guide.clone();
    legacy_guide
        .as_object_mut()
        .unwrap()
        .remove("clothing_bins");
    for area in legacy_guide["areas"].as_array_mut().unwrap() {
        area.as_object_mut().unwrap().remove("clothing_bins_url");
    }
    let legacy = trash_mobile::Edition::open(
        serde_json::to_vec(&sorting_pack["search"]).unwrap(),
        serde_json::to_vec(&legacy_guide).unwrap(),
        sorting_pack["catalogs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| serde_json::to_vec(row).unwrap())
            .collect(),
    )
    .unwrap();
    assert_eq!(
        legacy
            .place_directory_fallback("chiayi-city".into(), "clothing_bins".into())
            .unwrap()
            .url,
        national_recycling.url
    );
    for city in edition.municipalities() {
        edition
            .guidance(
                "bamboo-shoot-husk".into(),
                Context {
                    area: city.id.clone(),
                    date: "2026-12-04".into(),
                    district: None,
                    village: None,
                },
                None,
            )
            .unwrap_or_else(|error| panic!("{}: {error}", city.id));

        let name = format!("region-{}", city.id);
        install(&name);
        let descriptor = release.pack(name).unwrap();
        let published = serde_json::from_slice::<trash_core::visits::Region>(
            &fs::read(root.join(descriptor.url)).unwrap(),
        )
        .unwrap_or_else(|error| panic!("{}: {error}", city.id));
        let records = release
            .region(city.id.clone())
            .unwrap_or_else(|error| panic!("{}: {error}", city.id));
        if city.id == "new-taipei" {
            assert!(records.has_place_directory("schedule".into()));
            assert!(!records.has_place_directory("bins".into()));
        }
        if city.id == "chiayi-city" {
            let mut offsets = 0;
            let mut intersections = 0;
            for row in &published.snapshots["schedule"].records {
                let address = row.addr.as_ref().unwrap();
                let directions = records
                    .place_directions("schedule".into(), row.id.clone(), city.name.zh.clone())
                    .unwrap();
                if let Some(reference) = &row.house_reference {
                    offsets += 1;
                    assert_eq!(
                        directions.destination,
                        format!(
                            "{}{}{address}",
                            city.name.zh,
                            row.district.as_deref().unwrap_or_default()
                        )
                    );
                    assert_eq!(
                        directions.label.en,
                        "Walking directions to the printed location"
                    );
                    let note = directions.point_note.unwrap();
                    assert!(note.zh.contains(reference["address"].as_str().unwrap()));
                    assert_eq!(directions.point_source_url, row.point_source_url);
                } else if let Some(point) = row.point() {
                    assert_eq!(
                        directions.destination,
                        format!("{},{}", point.lat, point.lon)
                    );
                    if row.point_basis.as_deref() == Some("road_intersection") {
                        intersections += 1;
                        assert_eq!(directions.label.en, "Walk to the intersection");
                        assert_eq!(directions.point_source_url, row.point_source_url);
                    }
                } else {
                    assert_eq!(&directions.destination, address);
                }
            }
            assert_eq!(offsets, 18);
            assert!(intersections > 0);
        }
        let sample = records
            .list(trash_mobile::PlaceFilter {
                kind: "schedule".into(),
                district: "".into(),
                query: "".into(),
                date: None,
                stream: "".into(),
                route: "".into(),
                bounds: None,
                limit: 1,
                inventory: None,
            })
            .unwrap();
        for item in sample {
            assert_eq!(
                records
                    .place("schedule".into(), item.id.clone())
                    .unwrap()
                    .id,
                item.id
            );
        }
    }
    let home = trash_mobile::Coordinates {
        lat: 25.044,
        lon: 121.517,
    };
    let locality = release.locality(home.clone(), 0.0, true).unwrap().unwrap();
    assert_eq!(locality.area, "taipei");
    let region = release.region("taipei".into()).unwrap();
    let source: trash_core::visits::Region = serde_json::from_slice(
        &fs::read(root.join(release.pack("region-taipei".into()).unwrap().url)).unwrap(),
    )
    .unwrap();
    for kind in ["facilities", "bins", "clothing_bins"] {
        let published = &source.snapshots[kind].records[0];
        let row = region
            .list(trash_mobile::PlaceFilter {
                kind: kind.into(),
                district: "".into(),
                query: published.addr.clone().unwrap(),
                date: Some("2026-02-31".into()),
                stream: "food".into(),
                route: "a-route-from-the-schedule".into(),
                bounds: None,
                limit: 5,
                inventory: None,
            })
            .unwrap()
            .into_iter()
            .find(|row| row.id == published.id)
            .unwrap();
        assert_eq!(row.operator, published.operator);
        assert_eq!(row.permit, published.permit);
        assert_eq!(row.phone, published.phone);
    }
    let published_bins = &source.snapshots["bins"].records;
    let mut address_only = source.clone();
    address_only
        .snapshots
        .retain(|kind, _| kind == "facilities");
    let facilities = address_only.snapshots.get_mut("facilities").unwrap();
    facilities
        .records
        .retain(|row| row.operator.as_deref() == Some("天母"));
    let date = "2026-12-06"
        .parse::<trash_core::rules::LocalDate>()
        .unwrap()
        .naive();
    let tianmu = facilities.records[0].id.clone();
    assert_eq!(
        region
            .facility_reminder_times(tianmu.clone(), date.to_string())
            .unwrap(),
        Some(vec!["07:00".into(), "14:00".into(), "20:00".into()])
    );
    assert!(region
        .facility_reminder_times(tianmu, "2026-02-31".into())
        .is_err());
    let tianmu_id = facilities.records[0].id.clone();
    let week = region
        .reminder_week("facility".into(), tianmu_id.clone(), date.to_string())
        .unwrap();
    assert_eq!(
        week.iter().map(|day| day.date.as_str()).collect::<Vec<_>>(),
        [
            "2026-12-06",
            "2026-12-07",
            "2026-12-08",
            "2026-12-09",
            "2026-12-10",
            "2026-12-11",
            "2026-12-12"
        ]
    );
    let first = &week[0];
    assert!(!first.uncertain);
    assert_eq!(
        first
            .calls
            .iter()
            .filter(|call| call.id == tianmu_id)
            .map(|call| call.time.as_str())
            .collect::<Vec<_>>(),
        ["07:00", "14:00", "20:00"]
    );
    assert!(first
        .calls
        .iter()
        .all(|call| !call.address.is_empty() && !call.streams.is_empty()));
    assert!(region
        .reminder_week("facility".into(), tianmu_id, "2026-02-31".into())
        .is_err());
    assert!(region
        .reminder_week("stop".into(), "missing".into(), date.to_string())
        .is_err());
    let shipai = source.snapshots["facilities"]
        .records
        .iter()
        .find(|row| row.operator.as_deref() == Some("石牌"))
        .unwrap();
    assert_eq!(
        region
            .facility_reminder_times(shipai.id.clone(), date.to_string())
            .unwrap(),
        Some(vec![])
    );
    assert_eq!(
        region
            .facility_reminder_times("missing".into(), date.to_string())
            .unwrap(),
        None
    );
    let point = facilities.records[0].point().unwrap();
    facilities.records[0].lat = None;
    facilities.records[0].lon = None;
    for (point, expected) in [(None, &[420, 840, 1200][..]), (Some(point), &[][..])] {
        let visits = trash_core::visits::nearby_visits(
            [&address_only],
            trash_core::visits::Nearby {
                date,
                home_area: "taipei",
                district: "",
                point,
                radius: 50.0,
                saved: &Default::default(),
            },
        );
        assert_eq!(
            visits
                .visits
                .iter()
                .map(|visit| visit.start)
                .collect::<Vec<_>>(),
            expected
        );
    }
    for (inventory, kind) in [
        (
            Some(trash_mobile::BinInventory::CityManaged),
            Some("city_bin"),
        ),
        (
            Some(trash_mobile::BinInventory::VenueManaged),
            Some("venue_bin"),
        ),
        (None, None),
    ] {
        for bounds in [
            None,
            Some(trash_mobile::Bounds {
                south: 21.0,
                west: 118.0,
                north: 27.0,
                east: 123.0,
            }),
        ] {
            let mapped = bounds.is_some();
            let expected: std::collections::BTreeSet<_> = published_bins
                .iter()
                .filter(|row| kind.is_none_or(|kind| row.kind.as_deref() == Some(kind)))
                .filter(|row| !mapped || row.point().is_some())
                .map(|row| row.id.as_str())
                .collect();
            assert!(!expected.is_empty());
            let bins = region
                .list(trash_mobile::PlaceFilter {
                    kind: "bins".into(),
                    district: "".into(),
                    query: "".into(),
                    date: None,
                    stream: "".into(),
                    route: "".into(),
                    bounds,
                    limit: 2000,
                    inventory,
                })
                .unwrap();
            let ids: std::collections::BTreeSet<_> =
                bins.iter().map(|row| row.id.as_str()).collect();
            assert_eq!(ids, expected);
            assert!(bins
                .iter()
                .all(|row| inventory.is_none_or(|kind| row.inventory == Some(kind))));
            if !mapped {
                let mut paged_ids = Vec::new();
                let mut offset = 0;
                loop {
                    let page = region
                        .list_page(
                            trash_mobile::PlaceFilter {
                                kind: "bins".into(),
                                district: "".into(),
                                query: "".into(),
                                date: None,
                                stream: "".into(),
                                route: "".into(),
                                bounds: None,
                                limit: 20,
                                inventory,
                            },
                            offset,
                        )
                        .unwrap();
                    assert!((1..=20).contains(&page.rows.len()));
                    paged_ids.extend(page.rows.into_iter().map(|row| row.id));
                    let Some(next) = page.next_offset else { break };
                    assert_eq!(next, offset + 20);
                    offset = next;
                }
                assert!(paged_ids
                    .iter()
                    .map(String::as_str)
                    .eq(bins.iter().map(|row| row.id.as_str())));
            }
        }
    }
    let sofa = region
        .bulky_for("萬華區".into(), Some("sofa".into()))
        .unwrap()
        .unwrap();
    assert_eq!(sofa.selected_type.as_deref(), Some("furniture"));
    assert!(!sofa.separate_service);
    assert!(sofa
        .channels
        .iter()
        .any(|c| c.url.as_deref() == Some("tel:+886223022988")));
    assert!(!sofa
        .channels
        .iter()
        .any(|c| c.url.as_deref() == Some("tel:+886225949904")));
    let vehicles = region
        .bulky_for("萬華區".into(), Some("motor-vehicles".into()))
        .unwrap()
        .unwrap();
    assert!(vehicles.separate_service && vehicles.hide_district);
    assert_eq!(
        vehicles.instructions[0].action_url.as_deref(),
        Some("https://recyclecar.moenv.gov.tw/")
    );

    let pingtung = release.region("pingtung".into()).unwrap();
    for (district, fee_applies) in [("屏東市", true), ("潮州鎮", false)] {
        let mattress = pingtung
            .bulky_for(district.into(), Some("mattress".into()))
            .unwrap()
            .unwrap();
        assert_eq!(
            mattress
                .instructions
                .iter()
                .any(|rule| rule.detail.en.contains("pocket springs")),
            fee_applies
        );
        assert!(!mattress.separate_service);
    }
    let keelung = release.region("keelung".into()).unwrap();
    let appliances = keelung
        .bulky_for("".into(), Some("refrigerator".into()))
        .unwrap()
        .unwrap();
    assert!(appliances.separate_service);
    assert!(!appliances.hide_district);
    assert!(appliances
        .instructions
        .iter()
        .any(|rule| rule.action_url.as_deref() == Some("tel:+886224654142")));
    let furniture = keelung
        .bulky_for("中正區".into(), Some("furniture".into()))
        .unwrap()
        .unwrap();
    assert!(!furniture.separate_service);
    assert!(furniture
        .channels
        .iter()
        .any(|c| c.url.as_deref() == Some("tel:+886224666863")));

    let result = trash_mobile::nearby(
        vec![region],
        trash_mobile::NearbyRequest {
            context: Context {
                area: "taipei".into(),
                date: "2026-12-04".into(),
                district: None,
                village: None,
            },
            now_minute: 0,
            home: Some(home),
            radius: 400.0,
            saved: vec![],
        },
    )
    .unwrap();
    assert_eq!(result.visits.len(), 17);
}

#[test]
fn whole_day_pickups_survive_clock_changes_and_report_timetable_coverage() {
    use trash_mobile::PickupCoverage;
    let cache = tempdir().unwrap();
    let sorting = b"sorting";
    let source = "https://example.invalid/local-timetable";
    let bytes = serde_json::to_vec(&json!({"id":"taipei", "snapshots":{"schedule":{
        "catalog":source,"publisher":"Fixture","records":[
            {"id":"early","addr":"Market","district":"Local","time":"10:00","end_time":"10:10",
             "days":{"garbage":[5]},"lat":25.0,"lon":121.5,"time_basis":"departure","house_reference":{}},
            {"id":"evening","addr":"Market","district":"Local","time":"19:00","days":{"food":[5]},
              "lat":25.0,"lon":121.5,"house_reference":{}},
            {"id":"sparse","addr":"Depot","district":"Local","time":"20:00","days":{"garbage":[5]},"lat":25.12,"lon":121.5},
            {"id":"address","addr":"Address only","district":"Other","time":"18:00","days":{"garbage":[5]}},
            {"id":"unknown","district":"Local","lat":25.01,"lon":121.51,"days":{"food":[5]}}
        ]
    }}})).unwrap();
    let release = inspect(
        cache.path().to_str().unwrap(),
        "home-day",
        1,
        sorting,
        &bytes,
    )
    .unwrap();
    let pin = Coordinates {
        lat: 25.0,
        lon: 121.5,
    };
    // Discovery must work before installation to let the client fetch the omitted pack.
    assert_eq!(
        release.nearby_region_ids("taipei".into(), Some(pin.clone()), vec![]),
        ["taipei"]
    );
    let request = |district: &str| NearbyRequest {
        context: Context {
            area: "taipei".into(),
            date: "2026-12-04".into(),
            district: Some(district.into()),
            village: None,
        },
        now_minute: 600,
        home: Some(pin.clone()),
        radius: f64::INFINITY,
        saved: vec![],
    };
    assert!(matches!(
        trash_mobile::nearby(vec![], request("Local"))
            .unwrap()
            .coverage,
        PickupCoverage::MissingRegion
    ));
    release
        .install_pack("sorting".into(), sorting.to_vec())
        .unwrap();
    release.install_pack("region-taipei".into(), bytes).unwrap();
    let directory = release.region("taipei".into()).unwrap();
    let all = trash_mobile::nearby(vec![directory.clone()], request("Local")).unwrap();
    assert!(matches!(all.coverage, PickupCoverage::Covered));
    assert!(all.evidence_urls.contains(&source.to_string()));
    assert!(all.uncertain);
    assert_eq!(all.visits.len(), 3);
    assert!(all.visits[0].is_departure && all.visits[0].is_house_reference);
    assert_eq!(all.visits[0].streams, ["garbage"]);
    assert!(all.visits[2].distance_metres.unwrap() > 6400.0);
    let ids = |minute| {
        all.clock
            .at_minute(minute)
            .indexes
            .iter()
            .map(|i| all.visits[*i as usize].place.id.as_str())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(610), ["early", "sparse"]);
    assert_eq!(ids(611), ["evening", "sparse"]);
    assert!(ids(1201).is_empty());
    assert!(matches!(
        trash_mobile::nearby(vec![directory], request("Other"))
            .unwrap()
            .coverage,
        PickupCoverage::AddressOnly
    ));
    let bytes = br#"{"id":"taipei","snapshots":{}}"#;
    let service = inspect(
        cache.path().to_str().unwrap(),
        "unpublished",
        1,
        sorting,
        bytes,
    )
    .unwrap();
    service
        .install_pack("region-taipei".into(), bytes.to_vec())
        .unwrap();
    let empty = trash_mobile::nearby(
        vec![service.region("taipei".into()).unwrap()],
        request("Local"),
    )
    .unwrap();
    assert!(matches!(empty.coverage, PickupCoverage::Unpublished));
}
