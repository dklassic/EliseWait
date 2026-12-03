use trash_core::{Item, MatchKind, SearchIndex, ZhuyinConfig};

fn item(id: &str, name: &str, reading: &str) -> Item {
    let mut item: Item =
        toml::from_str(include_str!("../../../data/items/pet-bottle.toml")).unwrap();
    item.id = id.into();
    item.names.zh = name.into();
    item.names.en = id.replace('-', " ");
    item.aliases = Default::default();
    item.common_typos = Default::default();
    item.zhuyin.clear();
    item.zhuyin.insert(name.into(), vec![reading.into()]);
    item
}

fn dictionary() -> Vec<Item> {
    [
        include_str!("../../../data/items/pet-bottle.toml"),
        include_str!("../../../data/items/bottle-cap.toml"),
        include_str!("../../../data/items/mobile-phone.toml"),
        include_str!("../../../data/items/washbasin.toml"),
        include_str!("../../../data/items/cardboard-box.toml"),
        include_str!("../../../data/items/alkaline-battery.toml"),
        include_str!("../../../data/items/button-battery.toml"),
    ]
    .into_iter()
    .map(|data| toml::from_str(data).unwrap())
    .collect()
}

macro_rules! parity_test {
    ($name:ident,$body:block) => {
        #[cfg_attr(target_arch="wasm32",wasm_bindgen_test::wasm_bindgen_test)]
        #[cfg_attr(not(target_arch="wasm32"),test)]
        fn $name() $body
    };
}

parity_test!(search_acceptance, {
    let index = SearchIndex::new(dictionary(), ZhuyinConfig::default()).unwrap();
    for (query, id, kind) in [
        ("手機", "mobile-phone", MatchKind::ExactName),
        ("cellphone", "mobile-phone", MatchKind::ExactAlias),
        ("ＰＥＴ瓶", "pet-bottle", MatchKind::ExactAlias),
        ("ＰＥＴ瓶蓋", "bottle-cap", MatchKind::ExactAlias),
        ("保特瓶", "pet-bottle", MatchKind::RecordedTypo),
        ("保特平", "pet-bottle", MatchKind::PhoneticExact),
        ("抱特瓶", "pet-bottle", MatchKind::PhoneticTone),
        ("寶特貧", "pet-bottle", MatchKind::PhoneticNear),
        ("ㄅㄠˇ ㄊㄜˋ ㄆㄧㄣˊ", "pet-bottle", MatchKind::PhoneticNear),
        ("臉棚", "washbasin", MatchKind::PhoneticNear),
        ("ㄌㄧㄢˇㄆㄥˊ", "washbasin", MatchKind::PhoneticNear),
        ("紫箱", "cardboard-box", MatchKind::PhoneticNear),
        ("ㄅㄠˇㄊㄜˋㄆㄧㄥˊ", "pet-bottle", MatchKind::PhoneticExact),
        ("ㄅㄠˇ特瓶", "pet-bottle", MatchKind::PhoneticExact),
        ("寶特瓶蓋", "bottle-cap", MatchKind::ExactName),
    ] {
        let hits = index.search(query, 3);
        assert_eq!(
            hits.first().map(|h| (h.item_id.as_str(), h.kind)),
            Some((id, kind)),
            "{query}: {hits:?}"
        );
    }
    assert!(index
        .search("battrey", 8)
        .iter()
        .any(|hit| hit.item_id.ends_with("-battery")));
    assert!(index
        .search("phone mobile", 3)
        .iter()
        .any(|hit| hit.item_id == "mobile-phone"));
    assert!(index.search("astronomical quasar", 10).is_empty());
    assert!(index.search("保特平", 0).is_empty());
    assert!(index.search_with_phonetics("保特平", 8, false).is_empty());
});

parity_test!(regional_names_and_readings, {
    let mut items = dictionary();
    items.extend(
        [
            include_str!("../../../data/items/guava.toml"),
            include_str!("../../../data/items/eggshell.toml"),
            include_str!("../../../data/items/washing-machine.toml"),
            include_str!("../../../data/items/pineapple.toml"),
            include_str!("../../../data/items/shoes.toml"),
            include_str!("../../../data/items/papaya.toml"),
        ]
        .map(|data| toml::from_str::<Item>(data).unwrap()),
    );
    let index = SearchIndex::new(items, ZhuyinConfig::default()).unwrap();
    for (query, item, kind) in [
        ("芭樂", "guava", MatchKind::ExactName),
        ("guava", "guava", MatchKind::ExactName),
        ("拔辣", "guava", MatchKind::ExactAlias),
        ("菝仔", "guava", MatchKind::ExactHeadword),
        ("pua̍t-á", "guava", MatchKind::ExactAlias),
        ("PUAT8-A2", "guava", MatchKind::Pronunciation),
        ("ｐｕａｔ　ａ", "guava", MatchKind::Pronunciation),
        ("puat", "guava", MatchKind::Prefix),
        ("pauta", "guava", MatchKind::RegionalNear),
        ("朳仔", "guava", MatchKind::ExactHeadword),
        ("bad8 e2", "guava", MatchKind::Pronunciation),
        ("bdae", "guava", MatchKind::RegionalNear),
        ("la11 pad5 i31", "guava", MatchKind::Pronunciation),
        ("LAPDAE", "guava", MatchKind::RegionalNear),
        ("ông-lâi", "pineapple", MatchKind::ExactAlias),
        ("se sam gi", "washing-machine", MatchKind::Pronunciation),
        // Held out of every name, alias and authored reading.
        ("卵學", "eggshell", MatchKind::RegionalInferred),
        ("po2-tik8-pan5", "pet-bottle", MatchKind::RegionalInferred),
        ("bo tid pin", "pet-bottle", MatchKind::RegionalInferred),
    ] {
        let hit = index.search(query, 1);
        assert_eq!(
            hit.first().map(|h| (h.item_id.as_str(), h.kind)),
            Some((item, kind)),
            "{query}: {hit:?}"
        );
    }
    assert!(index.search_with_phonetics("PUAT8-A2", 5, false).is_empty());
    assert!(index.search_with_phonetics("卵學", 5, false).is_empty());
    assert!(index.search("puat/!/a", 5).is_empty());
    for (query, wrong_item) in [
        ("bare", "guava"),
        ("jade", "guava"),
        ("mug", "papaya"),
        ("pole", "shoes"),
    ] {
        assert!(
            !index
                .search(query, 10)
                .iter()
                .any(|hit| hit.item_id == wrong_item),
            "{query}"
        );
    }
    assert!(index
        .search("2032", 10)
        .iter()
        .all(|h| h.item_id != "guava"));
    let reloaded: SearchIndex =
        serde_json::from_slice(&serde_json::to_vec(&index).unwrap()).unwrap();
    assert_eq!(index.search("bad8 e2", 3), reloaded.search("bad8 e2", 3));
    assert!(reloaded
        .item("guava")
        .unwrap()
        .taiwanese
        .contains_key("菝仔"));
});

parity_test!(both_directions_with_same_medial_and_tone, {
    let entries = vec![
        item("en", "衣盆", "ㄧ ㄆㄣˊ"),
        item("eng", "衣棚", "ㄧ ㄆㄥˊ"),
        item("in", "衣貧", "ㄧ ㄆㄧㄣˊ"),
        item("ing", "衣瓶", "ㄧ ㄆㄧㄥˊ"),
    ];
    let on = SearchIndex::new(entries.clone(), ZhuyinConfig::default()).unwrap();
    let mut cfg = ZhuyinConfig::default();
    cfg.near_finals.clear();
    let off = SearchIndex::new(entries, cfg).unwrap();
    for (query, other) in [
        ("衣盆", "eng"),
        ("衣棚", "en"),
        ("衣貧", "ing"),
        ("衣瓶", "in"),
        ("ㄧˉ ㄆㄣˊ", "eng"),
        ("ㄧˉ ㄆㄥˊ", "en"),
        ("ㄧˉ ㄆㄧㄣˊ", "ing"),
        ("ㄧˉ ㄆㄧㄥˊ", "in"),
    ] {
        let hits = on.search(query, 8);
        assert!(hits[0].kind < MatchKind::PhoneticNear);
        assert!(
            hits.iter()
                .any(|h| h.item_id == other && h.kind == MatchKind::PhoneticNear),
            "{query} {hits:?}"
        );
        assert!(!off
            .search(query, 8)
            .iter()
            .any(|h| h.kind == MatchKind::PhoneticNear));
    }
    assert!(!on.search("衣盆", 8).iter().any(|h| h.item_id == "ing"));
});

parity_test!(neutral_tone_polyphony_and_validation, {
    let mut entries = dictionary();
    entries.push(item("neutral", "盒子", "ㄏㄜˊ ˙ㄗ"));
    let index = SearchIndex::new(entries.clone(), ZhuyinConfig::default()).unwrap();
    for q in ["ㄏㄜˊ ˙ㄗ", "ㄏㄜˊ ㄗ˙"] {
        assert_eq!(index.search(q, 1)[0].kind, MatchKind::PhoneticExact);
    }
    let mobile_hits = index.search("ㄏㄤˊ ㄉㄨㄥˋ ㄉㄧㄢˋ ㄏㄨㄚˋ", 10);
    assert!(!mobile_hits.iter().any(|h| h.item_id == "mobile-phone"));
    let wire = serde_json::to_vec(&index).unwrap();
    let rebuilt: SearchIndex = serde_json::from_slice(&wire).unwrap();
    assert_eq!(index.search("寶特貧", 4), rebuilt.search("寶特貧", 4));
    entries.push(entries[0].clone());
    assert!(SearchIndex::new(entries, ZhuyinConfig::default()).is_err());
});

parity_test!(literal_names_outrank_homophones, {
    let mut entries = dictionary();
    entries.push(item("other", "保特平", "ㄅㄠˇ ㄊㄜˋ ㄆㄧㄥˊ"));
    let index = SearchIndex::new(entries, ZhuyinConfig::default()).unwrap();
    let hits = index.search("保特平", 3);
    assert_eq!(
        (&*hits[0].item_id, hits[0].kind),
        ("other", MatchKind::ExactName)
    );
    assert!(hits
        .iter()
        .any(|h| h.item_id == "pet-bottle" && h.kind == MatchKind::PhoneticExact));
});

#[cfg(not(target_arch = "wasm32"))]
#[test]
fn published_dictionary_release_queries() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data");
    let mut items = Vec::new();
    for entry in std::fs::read_dir(root.join("items")).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|ext| ext == "toml") {
            items.push(toml::from_str(&std::fs::read_to_string(path).unwrap()).unwrap());
        }
    }
    let config =
        toml::from_str(&std::fs::read_to_string(root.join("search/zhuyin.toml")).unwrap()).unwrap();
    let index = SearchIndex::new(items, config).unwrap();
    for item in index.items() {
        for name in [&item.names.zh, &item.names.en] {
            assert!(
                index
                    .search(name, index.items().len())
                    .iter()
                    .any(|hit| hit.item_id == item.id && hit.kind == MatchKind::ExactName),
                "{name}"
            );
        }
    }
    for (query, expected) in [
        ("行動電話", "mobile-phone"),
        ("mobile phone", "mobile-phone"),
        ("筍殼", "bamboo-shoot-husk"),
        ("bamboo shoot husks", "bamboo-shoot-husk"),
        ("寶特平", "pet-bottle"),
        ("battrey", "alkaline-battery"),
        ("ＰＥＴ瓶蓋", "bottle-cap"),
    ] {
        let hits = index.search(query, 8);
        assert!(
            hits.iter().any(|hit| hit.item_id == expected),
            "{query}: {hits:?}"
        );
    }
    for query in ["電池", "battery", "batteries"] {
        let hits = index.search(query, 10);
        assert!(
            hits.iter()
                .filter(|hit| hit.item_id.ends_with("-battery"))
                .count()
                >= 2,
            "{query}: {hits:?}"
        );
    }
    let phonetic_cases = [
        ("保特平", "pet-bottle"),
        ("抱特瓶", "pet-bottle"),
        ("紫箱", "cardboard-box"),
        ("ㄅㄠˇ ㄊㄜˋ ㄆㄧㄥˊ", "pet-bottle"),
        ("寶特貧", "pet-bottle"),
        ("ㄅㄠˇ ㄊㄜˋ ㄆㄧㄣˊ", "pet-bottle"),
        ("臉棚", "washbasin"),
        ("ㄌㄧㄢˇ ㄆㄥˊ", "washbasin"),
    ];
    let mut without = 0;
    for (query, expected) in phonetic_cases {
        let found = |enabled| {
            index
                .search_with_phonetics(query, 3, enabled)
                .into_iter()
                .any(|h| h.item_id == expected)
        };
        assert!(found(true), "{query}");
        without += usize::from(found(false));
    }
    println!("Held-out queries with correct item in first three: {0}/{0} using phonetics, {without}/{0} without.", phonetic_cases.len());
    for query in [
        "astronomical quasar",
        "阿爾卑斯山脈",
        "高速鐵路車票訂位系統",
    ] {
        assert!(index.search(query, 10).is_empty(), "{query}");
    }
}
