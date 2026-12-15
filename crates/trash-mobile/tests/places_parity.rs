use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};
use trash_mobile::{
    edition_references, BoundaryIndex, Coordinates, DirectoryContext, JunctionLookup,
    MinistryDirectory, PlaceFilter, Release,
};

#[test]
fn ministry_cards_preserve_evidence_dates_materials_and_identity() {
    let data = json!([["竹北市","定點清運","J123","夜班","71",[],[
        [1,"十興路292巷","07:00","81",{"materials":{"general":{"days":[1,5],"time":"星期一 16:10 星期五 18:09"},"food":{"days":[],"time":""}}}],
        [2,"十興路302巷","07:00","82",{"prefer_local":true,"local":"municipal-stop"}]
    ],"2026-12-01"]]);
    let dir = MinistryDirectory::open(serde_json::to_vec(&data).unwrap()).unwrap();
    let found = dir.routes(
        "".into(),
        "新竹縣".into(),
        "新竹縣竹北市十興路２９２巷".into(),
        0,
    );
    assert_eq!(found.len(), 1);
    let cards = dir.cards("71".into(), "新竹縣".into(), "十興路292巷".into(), 0);
    assert_eq!(cards.len(), 1);
    let visit = |day: &str, stream: &str| {
        dir.visit(
            cards[0].id.clone(),
            day.into(),
            stream.into(),
            vec![],
            false,
        )
        .unwrap()
    };
    let valid = visit("2026-12-11", "garbage");
    assert_eq!(valid.time.as_deref(), Some("18:09"));
    assert_eq!(valid.next.unwrap().address, "十興路302巷");
    assert_eq!(visit("2026-12-12", "general").time, None);
    assert_eq!(visit("2026-12-11", "food").time, None);
    assert_eq!(
        dir.visit(
            "ministry-71-82".into(),
            "2026-12-11".into(),
            "general".into(),
            vec![],
            false
        )
        .unwrap()
        .time,
        None
    );
    assert!(dir
        .visit(
            "ministry-71-83".into(),
            "2026-12-11".into(),
            "general".into(),
            vec![],
            false
        )
        .is_none());
}

fn from_publication(root: &Path, store: &Path) -> Arc<Release> {
    let refs = edition_references(fs::read(root.join("current.json")).unwrap()).unwrap();
    Release::inspect(
        store.to_str().unwrap().into(),
        refs[0].id.clone(),
        fs::read(root.join(&refs[0].url)).unwrap(),
    )
    .unwrap()
}
fn install(root: &Path, release: &Release, id: &str) {
    let descriptor = release.pack(id.into()).unwrap();
    release
        .install_pack(id.into(), fs::read(root.join(descriptor.url)).unwrap())
        .unwrap();
}
fn context() -> DirectoryContext {
    DirectoryContext {
        city_name: "臺北市".into(),
        village: "".into(),
        days: vec![],
        saved_only: false,
        saved: vec![],
        today: "2026-12-11".into(),
        minute: 0,
        origin: None,
    }
}
fn filters(kind: &str) -> PlaceFilter {
    PlaceFilter {
        kind: kind.into(),
        district: "".into(),
        query: "".into(),
        date: Some("2026-12-11".into()),
        stream: "".into(),
        route: "".into(),
        bounds: None,
        limit: 20,
        inventory: None,
    }
}

#[test]
#[ignore = "requires a generated edition in ELISE_EDITION_DIR"]
fn published_places_agree_across_directory_detail_next_date_and_distance() {
    let root = PathBuf::from(std::env::var("ELISE_EDITION_DIR").unwrap());
    let store = tempfile::tempdir().unwrap();
    let release = from_publication(&root, store.path());
    for id in [
        "sorting",
        "region-taipei",
        "region-taoyuan",
        "ministry-hsinchu-county",
        "boundaries",
    ] {
        install(&root, &release, id)
    }
    let edition = release.activate_for_region("taipei".into()).unwrap();
    let links = edition.pickup_services("hsinchu-county".into(), "竹北市".into());
    assert!(
        links.iter().any(|l| l.url.contains("gup.com.tw")),
        "District operator must appear without its regional pack"
    );
    let ministry = release.ministry_directory("hsinchu-county".into()).unwrap();
    let official = ministry.routes("竹北市".into(), "新竹縣".into(), "十興路292巷".into(), 0);
    assert!(!official.is_empty());
    let cards = ministry.cards(
        official[0].id.clone(),
        "新竹縣".into(),
        "十興路292巷".into(),
        0,
    );
    let visit = ministry
        .visit(
            cards[0].id.clone(),
            "2026-12-11".into(),
            "general".into(),
            vec![],
            false,
        )
        .unwrap();
    assert!(!visit.materials.is_empty());
    assert!(visit.next.is_some());
    let region = release.open_region("taipei".into()).unwrap();
    let first = region.discover(filters("schedule"), context(), 0).unwrap();
    assert!(first.total > 20);
    assert_eq!(first.page.rows.len(), 20);
    let selected = &first.page.rows[0];
    let mut f = filters("schedule");
    f.query = selected.address.clone();
    let mut c = context();
    c.saved_only = true;
    c.saved = vec![selected.id.clone()];
    let single = region.discover(f, c, 0).unwrap();
    assert_eq!(single.total, 1);
    let mut f = filters("schedule");
    f.query = selected.address.clone();
    let mut c = context();
    c.minute = 1440;
    c.saved_only = true;
    c.saved = vec![selected.id.clone()];
    let expired = region.discover(f, c, 0).unwrap();
    assert_eq!(expired.total, 0);
    assert!(expired.next_date.is_some());
    let mut c = context();
    c.days = vec![6];
    let unique = region
        .visit_detail(
            selected.id.clone(),
            "2026-12-11".into(),
            "".into(),
            c.days.clone(),
        )
        .unwrap();
    assert!(!unique.scheduled);
    let blocked = region.discover(filters("schedule"), c, 0).unwrap();
    assert_eq!(blocked.total, 0);
    let f = filters("bins");
    let mut c = context();
    let origin = Coordinates {
        lat: 25.0478,
        lon: 121.5170,
    };
    c.origin = Some(origin.clone());
    let bins = region.discover(f, c, 0).unwrap();
    assert!(bins.total > 20);
    let meters: Vec<_> = bins
        .page
        .rows
        .into_iter()
        .filter_map(|r| {
            r.point
                .map(|p| trash_mobile::place_distance(origin.clone(), p))
        })
        .collect();
    assert!(meters.len() > 2 && meters.windows(2).all(|w| w[0] <= w[1]));
    let taoyuan = release.open_region("taoyuan".into()).unwrap();
    let stop = taoyuan
        .visit_detail(
            "moenv-H32020001-1-734b26d735b3".into(),
            "2026-12-11".into(),
            "general".into(),
            vec![],
        )
        .unwrap();
    assert_eq!(stop.junction_streets.len(), 2);
    let bytes = release.pack("boundaries".into()).unwrap().url;
    let boundaries = BoundaryIndex::open(fs::read(root.join(bytes)).unwrap()).unwrap();
    let resolve = |second_x: &str| {
        let lookup = JunctionLookup::start(
            "hsinchu-county".into(),
            "新竹縣".into(),
            "竹北市".into(),
            vec!["文田街".into(), "三民路".into()],
        )
        .unwrap();
        let responses=[
            "<countyItems><countyItem><countyname>新竹縣</countyname><countycode>J</countycode></countyItem></countyItems>".into(),
            "<townItems><townItem><townname>竹北市</townname><towncode01>J01</towncode01></townItem></townItems>".into(),
            "<crossRoads><crossRoad><name>三民路</name><x>121.01538445055584</x><y>24.83290395081769</y></crossRoad></crossRoads>".into(),
            format!("<crossRoads><crossRoad><name>文田街</name><x>{second_x}</x><y>24.83290395081769</y></crossRoad></crossRoads>")];
        for response in responses {
            assert!(lookup
                .next_url()
                .unwrap()
                .starts_with("https://api.nlsc.gov.tw/"));
            lookup
                .accept(response.into_bytes(), boundaries.clone())
                .unwrap();
        }
        assert!(lookup.next_url().is_none());
        lookup.point()
    };
    assert!(resolve("121.01538445055584").is_some());
    assert!(resolve("121.015385").is_none());
}

#[test]
#[ignore = "requires generated edition and bundled sorting assets"]
fn previous_region_uses_only_identical_verified_operator_data() {
    let current = PathBuf::from(std::env::var("ELISE_EDITION_DIR").unwrap());
    let bundled = PathBuf::from(std::env::var("ELISE_SORTING_DIR").unwrap());
    let store = tempfile::tempdir().unwrap();
    let published = from_publication(&current, store.path());
    let get_pack =
        |id: &str| fs::read(current.join(published.pack(id.into()).unwrap().url)).unwrap();
    let sorting = get_pack("sorting");
    // The previous region uses the exact JSON bytes of this release with the
    // single newly published pickup_actions member removed. Do not reserialize:
    // the whole-pack compatibility digest covers publisher order and spelling.
    let new_region = String::from_utf8(get_pack("region-taoyuan")).unwrap();
    let marker = r#","pickup_actions":"#;
    let first = new_region.find(marker).unwrap();
    let start = first + marker.len();
    let mut value = serde_json::Deserializer::from_str(&new_region[start..]).into_iter::<Value>();
    assert!(value.next().unwrap().unwrap().is_object());
    let previous = format!(
        "{}{}",
        &new_region[..first],
        &new_region[start + value.byte_offset()..]
    )
    .into_bytes();
    let descriptor = |bytes: &[u8], dependencies: &[&str]| {
        let hash = format!("{:x}", Sha256::digest(bytes));
        json!({"sha256": hash, "url": format!("packs/{hash}.json"), "bytes":bytes.len(), "dependencies":dependencies})
    };
    let body = json!({"schema":{"major":1,"minor":0},"source_revision":"previous",
        "reader_capabilities":["sorting-v1","regions-v1"],
        "packs":{"sorting":descriptor(&sorting,&[]),"region-taoyuan":descriptor(&previous,&["sorting"])}}).to_string();
    let id = format!("{:x}", Sha256::digest(body.as_bytes()));
    let manifest = format!(r#"{},"id":"{}"}}"#, &body[..body.len() - 1], id);
    let release = Release::inspect(
        store.path().to_str().unwrap().into(),
        id,
        manifest.into_bytes(),
    )
    .unwrap();
    release.install_pack("sorting".into(), sorting).unwrap();
    release
        .install_pack("region-taoyuan".into(), previous)
        .unwrap();
    let dir = store.path().join("pickup-compat");
    fs::create_dir(&dir).unwrap();
    let filename = dir.join("taoyuan.json");
    let extras = fs::read(bundled.join("pickup-compat/taoyuan.json")).unwrap();
    fs::write(&filename, &extras).unwrap();
    let region = release.open_region("taoyuan".into()).unwrap();
    let id = "moenv-H33420001-1-3908591c07ce";
    let get = |date: &str, material: &str, today: &str| {
        region.pickup_handoffs(id.into(), date.into(), material.into(), today.into())
    };
    assert!(get("2026-12-11", "garbage", "2026-12-11")
        .iter()
        .any(|a| a.note.as_ref().is_some_and(|n| n.en.contains("即時動態"))));
    assert!(get("2026-12-12", "garbage", "2026-12-12").is_empty());
    assert!(get("2026-12-11", "food", "2026-12-11").is_empty());
    assert!(get("2026-12-11", "garbage", "2026-12-12").is_empty());
    let mut incompatible: serde_json::Value = serde_json::from_slice(&extras).unwrap();
    incompatible["digest"] = serde_json::Value::String("0".repeat(64));
    fs::write(filename, serde_json::to_vec(&incompatible).unwrap()).unwrap();
    let mismatch = release.open_region("taoyuan".into()).unwrap();
    assert!(mismatch
        .pickup_handoffs(
            id.into(),
            "2026-12-11".into(),
            "garbage".into(),
            "2026-12-11".into()
        )
        .is_empty());
}
