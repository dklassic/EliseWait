use serde_json::{json, Value};
use std::{fs, path::Path};
use trash_mobile::{Context, Edition, EditionError};

#[test]
fn missing_and_incompatible_data_are_typed() {
    assert!(matches!(
        Edition::open(vec![], vec![], vec![]),
        Err(EditionError::MissingData)
    ));
    assert!(matches!(
        Edition::open(b"{\"schema_version\":2}".to_vec(), b"{}".to_vec(), vec![]),
        Err(EditionError::IncompatibleData)
    ));
}

#[test]
#[ignore = "run with ELISE_SORTING_DIR pointing to the validated release sorting assets"]
fn matches_released_browser_search_and_guidance() {
    let directory = std::env::var("ELISE_SORTING_DIR").expect("ELISE_SORTING_DIR");
    let directory = Path::new(&directory);
    let catalogs = fs::read_dir(directory.join("catalogs"))
        .unwrap()
        .map(|entry| fs::read(entry.unwrap().path()).unwrap())
        .collect();
    let guide = fs::read(directory.join("guide.json")).unwrap();
    let search = fs::read(directory.join("search.json")).unwrap();
    let inputs = fs::read_dir(directory.join("catalogs"))
        .unwrap()
        .map(|entry| {
            let path = entry.unwrap().path();
            let data = fs::read(&path).unwrap();
            let catalog: trash_core::guidance::Catalog =
                serde_json::from_slice(&data).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            (catalog.area.clone(), catalog)
        })
        .collect();
    trash_core::guidance::Sorting::new(
        serde_json::from_slice(&search).unwrap(),
        serde_json::from_slice(&guide).unwrap(),
        inputs,
    )
    .map_err(|e| panic!("{e}"))
    .ok();
    let edition = Edition::open(
        fs::read(directory.join("search.json")).unwrap(),
        fs::read(directory.join("guide.json")).unwrap(),
        catalogs,
    )
    .unwrap();
    assert_eq!(edition.municipalities().len(), 22);
    let fixture: Value = serde_json::from_str(include_str!("fixtures/sorting.json")).unwrap();
    for vector in fixture["vectors"].as_array().unwrap() {
        let query = vector["query"].as_str().unwrap();
        let hits = edition.search(query.into(), 5);
        let actual = hits
            .iter()
            .map(|hit| json!({"id": hit.item.id, "suggestion": hit.suggestion}))
            .collect::<Vec<_>>();
        assert_eq!(json!(actual), vector["hits"], "{query}");
        let context = || Context {
            area: vector["area"].as_str().unwrap().into(),
            date: fixture["date"].as_str().unwrap().into(),
            district: None,
            village: None,
        };
        let item = &hits[0].item;
        assert!(!item.name.zh.is_empty());
        assert!(!item.name.en.is_empty());
        let guide = edition.guidance(item.id.clone(), context(), None).unwrap();
        let handoffs = guide.handoffs.iter().map(|row| json!({
            "stream": row.stream, "action": row.action, "condition": row.condition, "source": row.evidence_urls[0]
        })).collect::<Vec<_>>();
        assert_eq!(json!(handoffs), vector["handoffs"], "{query}");
        if let Some(condition) = guide.handoffs.iter().find_map(|row| row.condition.clone()) {
            let selected = edition
                .guidance(item.id.clone(), context(), Some(condition.clone()))
                .unwrap();
            assert_eq!(selected.selected_condition, Some(condition));
            assert_eq!(selected.handoffs.len(), 1);
        }
    }
}

#[test]
#[ignore = "run against released sorting files"]
fn municipal_catalog_journeys_and_publisher_directory() {
    use trash_mobile::directory_sources;
    let root = std::path::PathBuf::from(std::env::var("ELISE_SORTING_DIR").unwrap());
    let read = |name: &str| fs::read(root.join(name)).unwrap();
    let catalogs = fs::read_dir(root.join("catalogs"))
        .unwrap()
        .map(|f| fs::read(f.unwrap().path()).unwrap())
        .collect();
    let edition = Edition::open(read("search.json"), read("guide.json"), catalogs).unwrap();
    let context = |area: &str| Context {
        area: area.into(),
        date: "2026-12-05".into(),
        district: None,
        village: None,
    };
    let query = |area: &str, q: &str, stream: &str, tag: &str| {
        edition
            .municipal_catalog(context(area), q.into(), stream.into(), tag.into())
            .unwrap()
    };
    let diaper = query("new-taipei", "紙尿布", "", "")
        .rows
        .into_iter()
        .find(|hit| hit.item.id == "diaper")
        .unwrap();
    let condition = diaper
        .condition
        .expect("unique New Taipei publisher name preselects its condition");
    let detail = edition
        .guidance("diaper".into(), context("new-taipei"), Some(condition))
        .unwrap();
    assert_eq!(detail.handoffs.len(), 1);
    assert!(query("taipei", "clothing bins near me", "", "").clothing);
    assert!(query("taipei", "附近的舊衣回收箱", "", "").clothing);
    assert!(query("taipei", "zzzzqqqq", "", "").needs_guide);
    let all = query("taipei", "", "all", "");
    assert_eq!(all.total as usize, all.rows.len());
    assert!(all.total > 1000);
    let count = all
        .counts
        .iter()
        .find(|c| c.stream == "recycling")
        .unwrap()
        .count;
    assert_eq!(
        query("taipei", "", "recycling", "").rows.len(),
        count as usize
    );
    let contacts = edition.item_support("changhua".into(), "鹿港鎮".into(), "".into());
    assert!(contacts.phones.contains(&"047773274".into()));
    assert_eq!(contacts.hotline.as_deref(), Some("0800-085-717"));
    assert!(edition
        .item_support("taipei".into(), "".into(), "acrylic-sheet".into())
        .edit_url
        .is_some());
    assert!(edition
        .guide_choices("taipei".into())
        .iter()
        .any(|c| c.action.as_deref() == Some("trucks")));
    let comparison = edition
        .compare_item(context("keelung"), "ntpc-led-desk-lamp".into(), None)
        .unwrap();
    assert!(comparison.examples.iter().any(
        |city| city.area == "new-taipei" && city.handoffs.iter().any(|r| !r.photos.is_empty())
    ));
    let photos = edition
        .photo_examples(context("keelung"), "ntpc-led-desk-lamp".into(), false)
        .unwrap();
    assert!(photos
        .iter()
        .any(|e| e.area == "new-taipei" && !e.photos.is_empty()));
    assert!(photos.iter().all(|e| e.area != "keelung"));
    assert!(edition.regional_readings("taiwanese".into()).len() > 300);
    assert!(edition.regional_readings("hakka".into()).len() > 160);
    let sources = read("source-records.json");
    let all = directory_sources(sources.clone(), "".into(), "".into()).unwrap();
    let local = directory_sources(sources.clone(), "taipei".into(), "".into()).unwrap();
    assert!(all.len() > 1000 && all.len() > local.len());
    assert!(
        directory_sources(sources.clone(), "taipei".into(), "national".into())
            .unwrap()
            .len()
            >= 26
    );
    assert!(
        directory_sources(sources.clone(), "".into(), "臺北市".into())
            .unwrap()
            .iter()
            .any(|r| !r.snapshots.is_empty())
    );
    assert!(directory_sources(
        sources,
        "".into(),
        "nonexistent-directory-source-zzz".into()
    )
    .unwrap()
    .is_empty());
}
