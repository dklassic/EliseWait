use trash_core::rules::{LocalDate, Rule, RuleFile, RuleQuery};

macro_rules! parity_test {
    ($name:ident,$body:block) => {
        #[cfg_attr(target_arch="wasm32",wasm_bindgen_test::wasm_bindgen_test)]
        #[cfg_attr(not(target_arch="wasm32"),test)]
        fn $name() $body
    };
}

fn city() -> RuleFile {
    toml::from_str(include_str!("../../../data/rules/taipei.toml")).unwrap()
}

fn query<'a>(item: &'a str) -> RuleQuery<'a> {
    RuleQuery {
        area: "taipei",
        item,
        date: "2026-12-03".parse().unwrap(),
        district: None,
        village: None,
        condition: None,
    }
}

fn scoped(template: &Rule, district: Option<&str>, village: Option<&str>, name: &str) -> Rule {
    let mut rule = template.clone();
    rule.district = district.map(str::to_owned);
    rule.village = village.map(str::to_owned);
    rule.instructions.en = name.to_owned();
    rule
}

parity_test!(
    catalog_overlays_only_the_matching_scope_condition_and_dates,
    {
        let mut file = city();
        let mut original = file.rule[0].clone();
        original.effective_from = None;
        original.effective_to = None;
        let current = Rule {
            catalog: true,
            effective_from: Some("2026-12-04".parse().unwrap()),
            ..scoped(&original, None, None, "catalog")
        };
        let district = scoped(&original, Some("District"), None, "district");
        let mut special = scoped(&original, None, None, "other material");
        special.condition = Some("special".into());
        special.condition_names = Some(original.instructions.clone());
        let future = Rule {
            effective_from: Some("2026-12-08".parse().unwrap()),
            ..scoped(&original, None, None, "later")
        };
        let q = query(&original.item);
        let today = RuleQuery {
            date: "2026-12-04".parse().unwrap(),
            ..q
        };
        file.rule = vec![original.clone(), current, district, special];
        let answers = |q| {
            file.resolve(q)
                .unwrap()
                .into_iter()
                .map(|r| r.instructions.en.as_str())
                .collect::<Vec<_>>()
        };
        assert!(answers(q).contains(&original.instructions.en.as_str()));
        assert!(!answers(q).contains(&"catalog"));
        assert!(answers(today).contains(&"catalog"));
        assert!(!answers(today).contains(&original.instructions.en.as_str()));
        assert_eq!(
            answers(RuleQuery {
                district: Some("District"),
                condition: Some("other-condition"),
                ..today
            }),
            ["district"]
        );
        assert!(answers(RuleQuery {
            condition: Some("special"),
            ..today
        })
        .contains(&"other material"));
        file.rule.push(future);
        let resolved = file
            .resolve(RuleQuery {
                date: "2026-12-09".parse().unwrap(),
                ..today
            })
            .unwrap();
        assert!(resolved.iter().any(|r| r.instructions.en == "later"));
        assert!(!resolved.iter().any(|r| r.catalog));
    }
);

parity_test!(validate_component_handoffs_and_photo_metadata, {
    use trash_core::rules::{CatalogPhoto, HandoffStep};
    let mut file = city();
    file.rule.truncate(1);
    let label = file.rule[0].instructions.clone();
    let step = HandoffStep {
        label,
        action_kind: "pickup".into(),
        pickup_stream: Some("recycling".into()),
        action_url: None,
    };
    file.rule[0].action_kind = "components".into();
    file.rule[0].steps = vec![step];
    file.rule[0].photos = vec![CatalogPhoto {
        inline: false,
        source_page: false,
        url: "https://example.org/item.jpg".into(),
        thumbnail: Some("./media/new-taipei/abc123.jpg".into()),
    }];
    file.validate().unwrap();
    file.rule[0].steps[0].pickup_stream = None;
    assert!(file.validate().is_err());
    file.rule[0].steps[0].action_kind = "dropoff".into();
    file.validate().unwrap();
    file.rule[0].photos[0].thumbnail = Some("./media/new-taipei/../other.jpg".into());
    assert!(file.validate().is_err());
});

parity_test!(published_areas_dates_and_conditions, {
    let rules = city();
    rules.validate().unwrap();
    let round_trip: RuleFile =
        serde_json::from_str(&serde_json::to_string(&rules).unwrap()).unwrap();
    assert_eq!(round_trip.reviewed, rules.reviewed);
    let q = query("plastic-bag");
    assert_eq!(rules.resolve(q).unwrap().len(), 2);
    assert_eq!(
        rules
            .resolve(RuleQuery {
                condition: Some("soiled"),
                ..q
            })
            .unwrap()[0]
            .stream,
        "general"
    );
    assert_eq!(
        rules
            .resolve(RuleQuery {
                condition: Some("clean"),
                ..q
            })
            .unwrap()[0]
            .stream,
        "recycling"
    );
    assert!(rules
        .resolve(RuleQuery {
            condition: Some("unknown"),
            ..q
        })
        .unwrap()
        .is_empty());
    assert!(rules
        .resolve(RuleQuery {
            area: "new-taipei",
            ..q
        })
        .unwrap()
        .is_empty());
    let q = query("bamboo-shoot-husk");
    assert!(rules
        .resolve(RuleQuery {
            date: "2025-12-31".parse().unwrap(),
            ..q
        })
        .unwrap()
        .is_empty());
    assert_eq!(
        rules
            .resolve(RuleQuery {
                date: "2026-01-01".parse().unwrap(),
                ..q
            })
            .unwrap()
            .len(),
        1
    );
    let new_taipei: RuleFile =
        toml::from_str(include_str!("../../../data/rules/new-taipei.toml")).unwrap();
    new_taipei.validate().unwrap();
    assert_ne!(
        rules.resolve(q).unwrap()[0].stream,
        new_taipei
            .resolve(RuleQuery {
                area: "new-taipei",
                ..q
            })
            .unwrap()[0]
            .stream
    );
});

parity_test!(specificity_and_explicit_geographic_coverage, {
    let mut rules = city();
    let base = rules.rule[0].clone();
    rules.rule = vec![
        scoped(&base, None, None, "all city"),
        scoped(&base, Some("d1"), None, "district"),
        scoped(&base, Some("d1"), Some("v1"), "village"),
        scoped(&base, Some("d2"), Some("v2"), "other village"),
    ];
    let q = query(&base.item);
    let names = |q| {
        rules
            .resolve(q)
            .unwrap()
            .into_iter()
            .map(|r| r.instructions.en.as_str())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        names(q),
        ["all city", "district", "village", "other village"]
    );
    let in_d1 = RuleQuery {
        district: Some("d1"),
        ..q
    };
    assert_eq!(names(in_d1), ["district", "village"]);
    assert_eq!(
        names(RuleQuery {
            village: Some("v1"),
            ..in_d1
        }),
        ["village"]
    );
    assert_eq!(
        names(RuleQuery {
            village: Some("v3"),
            ..in_d1
        }),
        ["district"]
    );
    assert_eq!(
        names(RuleQuery {
            district: Some("d3"),
            ..q
        }),
        ["all city"]
    );
    assert!(rules
        .resolve(RuleQuery {
            village: Some("v1"),
            ..q
        })
        .is_err());
    rules.covers_subareas = false;
    assert!(rules
        .resolve(RuleQuery {
            district: Some("d3"),
            ..q
        })
        .unwrap()
        .is_empty());
    rules.rule[0].covers_subareas = Some(true);
    assert_eq!(
        rules
            .resolve(RuleQuery {
                district: Some("d3"),
                ..q
            })
            .unwrap()
            .len(),
        1
    );
    rules.rule[0].covers_subareas = Some(false);
    rules.covers_subareas = true;
    assert!(rules
        .resolve(RuleQuery {
            district: Some("d3"),
            ..q
        })
        .unwrap()
        .is_empty());
});

parity_test!(overlapping_rules_and_invalid_dates, {
    let mut rules = city();
    let base = rules.rule[0].clone();
    let q = query(&base.item);
    let mut dated = base.clone();
    dated.effective_from = Some("2026-11-01".parse().unwrap());
    dated.effective_to = Some(q.date);
    // Two overlapping, equally applicable published answers must survive.
    rules.rule = vec![base.clone(), dated.clone()];
    assert_eq!(rules.resolve(q).unwrap().len(), 2);
    assert_eq!(
        rules
            .resolve(RuleQuery {
                date: "2026-12-04".parse().unwrap(),
                ..q
            })
            .unwrap()
            .len(),
        1
    );
    dated.effective_to = Some("2026-10-01".parse().unwrap());
    rules.rule = vec![dated];
    assert!(rules.validate().is_err());
    assert!("2025-02-29".parse::<LocalDate>().is_err());
    assert!("2024-02-29".parse::<LocalDate>().is_ok());
    assert!("2026-12-03T00:00:00Z".parse::<LocalDate>().is_err());
});
