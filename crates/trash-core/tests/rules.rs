use trash_core::rules::{LocalDate, Rule, RuleFile, RuleQuery};
use trash_core::Localized;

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

parity_test!(direct_variant_rule_wins_only_within_its_scope, {
    let mut file = city();
    let mut inherited = file.rule[0].clone();
    inherited.catalog = true;
    inherited.item = "steel-cart".into();
    inherited.scope_source_item = Some("handcart".into());
    inherited.scope_digest = Some("c".repeat(64));
    inherited.source_name = Some("手推車".into());
    inherited.effective_from = Some("2026-12-04".parse().unwrap());
    inherited.effective_to = None;
    inherited.covers_subareas = Some(true);
    inherited.condition = None;
    inherited.condition_names = None;
    inherited.district = None;
    inherited.village = None;
    let mut direct = scoped(
        &inherited,
        Some("X"),
        None,
        "District-specific damaged cart",
    );
    direct.scope_source_item = None;
    direct.scope_digest = None;
    direct.effective_from = Some("2026-12-01".parse().unwrap());
    direct.effective_to = Some("2026-12-06".parse().unwrap());
    direct.condition = Some("damaged".into());
    direct.condition_names = Some(direct.instructions.clone());
    file.rule = vec![inherited, direct];
    for (district, condition, date, use_direct) in [
        ("X", "damaged", "2026-12-05", true),
        ("X", "intact", "2026-12-05", false),
        ("Y", "damaged", "2026-12-05", false),
        ("X", "damaged", "2026-12-07", false),
    ] {
        let answer = file
            .resolve_guidance(RuleQuery {
                district: Some(district),
                condition: Some(condition),
                date: date.parse().unwrap(),
                ..query("steel-cart")
            })
            .unwrap();
        assert_eq!(answer.len(), 1);
        assert_eq!(answer[0].rule.scope_source_item.is_none(), use_direct);
    }
    let mut generic = file.rule[0].clone();
    generic.catalog = false;
    generic.listed = false;
    generic.guide_choice = Some("material".into());
    generic.effective_from = Some("2026-12-05".parse().unwrap());
    generic.scope_source_item = None;
    generic.scope_digest = None;
    file.rule.push(generic);
    let answers = file
        .resolve_guidance(RuleQuery {
            district: Some("Y"),
            date: "2026-12-05".parse().unwrap(),
            ..query("steel-cart")
        })
        .unwrap();
    assert_eq!(answers.len(), 1);
    assert_eq!(
        answers[0].rule.scope_source_item.as_deref(),
        Some("handcart")
    );
    file.rule.truncate(2);
    file.rule[0].district = Some("X".into());
    file.rule[0].condition = Some("damaged".into());
    file.rule[1].district = None;
    file.rule[1].condition = None;
    file.rule[1].covers_subareas = Some(true);
    for (date, direct_active) in [("2026-12-05", true), ("2026-12-07", false)] {
        let resolved = file
            .resolve(RuleQuery {
                date: date.parse().unwrap(),
                ..query("steel-cart")
            })
            .unwrap();
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].scope_source_item.is_none(), direct_active);
    }
});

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

parity_test!(catalog_comparison_keeps_the_tags_and_item_evidence, {
    use trash_core::rules::{CatalogPhoto, CatalogRelation};
    let mut file = city();
    let mut guide = file.rule[0].clone();
    guide.guide_choice = Some("plastic-bottle".into());
    guide.days.clear();
    guide.effective_from = None;
    guide.instructions.en = "Rinse qualifying bottles.".into();
    let baseline = Rule {
        comparison_only: true,
        ..guide.clone()
    };
    let mut authored = scoped(&guide, None, None, "Remove the foil seal.");
    authored.guide_choice = None;
    authored.instructions.zh = "拆除鋁箔封膜。".into();
    let mut row = scoped(
        &authored,
        None,
        None,
        "Empty, rinse and keep the cap separately.",
    );
    row.catalog = true;
    row.source_name = Some("寶特瓶".into());
    row.source_url = "https://example.org/directory/bottle".into();
    row.photos = vec![CatalogPhoto {
        url: "https://example.org/bottle.jpg".into(),
        inline: false,
        thumbnail: None,
        source_page: false,
    }];
    row.effective_from = Some("2026-12-04".parse().unwrap());
    row.pickup_stream = Some(row.stream.clone());
    let q = query(&row.item);
    let current = RuleQuery {
        date: "2026-12-04".parse().unwrap(),
        ..q
    };
    file.rule = vec![authored.clone(), baseline.clone(), row.clone()];
    let older = file.resolve_guidance(q).unwrap();
    assert_eq!(older.len(), 1);
    assert_eq!(older[0].catalog_relation, Some(CatalogRelation::Agreement));
    assert!(older[0].catalog_evidence.unwrap().photos.is_empty());
    let answers = file.resolve_guidance(current).unwrap();
    let answer = &answers[0];
    assert_eq!(answers.len(), 1);
    assert_eq!(answer.catalog_relation, Some(CatalogRelation::Agreement));
    assert_eq!(answer.rule.instructions.en, guide.instructions.en);
    assert_eq!(answer.rule.source_url, guide.source_url);
    assert_eq!(answer.rule.guide_choice, guide.guide_choice);
    assert_eq!(
        answer.catalog_evidence.unwrap().photos[0].url,
        row.photos[0].url
    );
    assert_eq!(
        answer.item_evidence.unwrap().instructions.en,
        authored.instructions.en
    );

    // A municipality may narrow the pickup weekdays without changing classification.
    file.rule[1].days = vec![1, 2, 3, 4, 5, 6];
    file.rule[0].days = vec![2, 4, 6];
    let answer = file.resolve_guidance(current).unwrap().pop().unwrap();
    assert_eq!(answer.catalog_relation, Some(CatalogRelation::Exception));
    assert_eq!(answer.rule.days, [2, 4, 6]);
    assert_eq!(answer.catalog_evidence.unwrap().source_url, row.source_url);
    assert_eq!(answer.rule.instructions.en, authored.instructions.en);
});

parity_test!(catalog_disagreements_apply_only_in_published_scopes, {
    use trash_core::rules::{CatalogRelation, HandoffStep};
    let mut file = city();
    let mut guide = file.rule[0].clone();
    guide.effective_from = None;
    guide.days.clear();
    guide.guide_choice = Some("metal".into());
    let mut selected = scoped(
        &guide,
        Some("Pitou"),
        None,
        "Separate the hose from the head.",
    );
    selected.guide_choice = None;
    selected.catalog = true;
    selected.condition = Some("mixed".into());
    selected.condition_names = Some(guide.instructions.clone());
    selected.action_kind = "components".into();
    selected.steps = vec![HandoffStep {
        label: guide.instructions.clone(),
        action_kind: "pickup".into(),
        pickup_stream: Some("general".into()),
        action_url: None,
    }];
    let q = query(&guide.item);
    file.rule = vec![
        guide.clone(),
        Rule {
            comparison_only: true,
            ..guide.clone()
        },
        selected.clone(),
    ];
    let wrong_town = RuleQuery {
        district: Some("Other"),
        condition: Some("mixed"),
        ..q
    };
    assert!(file
        .resolve_guidance(wrong_town)
        .unwrap()
        .iter()
        .all(|r| r.rule.steps.is_empty()));
    let town = RuleQuery {
        district: Some("Pitou"),
        condition: Some("mixed"),
        ..q
    };
    let answer = file.resolve_guidance(town).unwrap().pop().unwrap();
    assert_eq!(answer.catalog_relation, Some(CatalogRelation::Exception));
    assert_eq!(answer.rule.steps.len(), 1);

    file.rule[2].action_kind = "pickup".into();
    file.rule[2].steps.clear();
    file.rule[2].pickup_stream = Some("general".into());
    let answer = file.resolve_guidance(town).unwrap().pop().unwrap();
    assert_eq!(answer.catalog_relation, Some(CatalogRelation::Exception));
    assert_eq!(answer.rule.stream, "recycling");
    assert_eq!(answer.rule.pickup_stream.as_deref(), Some("general"));
    file.rule[2].pickup_stream = Some("recycling".into());
    let answer = file.resolve_guidance(town).unwrap().pop().unwrap();
    assert_eq!(answer.catalog_relation, Some(CatalogRelation::Agreement));
    assert_eq!(answer.rule.district.as_deref(), Some("Pitou"));
    assert_eq!(answer.rule.condition.as_deref(), Some("mixed"));
});

parity_test!(
    unclassified_sources_supplement_and_explicit_directions_specialize,
    {
        use trash_core::rules::CatalogRelation;
        let mut file = city();
        let mut base = file.rule[0].clone();
        base.effective_from = None;
        base.guide_choice = Some("bottles".into());
        let mut info = scoped(
            &base,
            None,
            None,
            "See the published chart for the examples and photograph.",
        );
        info.guide_choice = None;
        info.catalog = true;
        info.stream = "check".into();
        info.days.clear();
        info.action_kind = "consult".into();
        info.official_category = Some("容器".into());
        let item_id = info.item.clone();
        let q = query(&item_id);
        file.rule = vec![
            base.clone(),
            Rule {
                comparison_only: true,
                ..base
            },
            info,
        ];
        let answer = file.resolve_guidance(q).unwrap().pop().unwrap();
        assert_eq!(answer.catalog_relation, Some(CatalogRelation::EvidenceOnly));
        assert_eq!(answer.rule.stream, "recycling");
        assert_eq!(
            answer
                .catalog_evidence
                .unwrap()
                .official_category
                .as_deref(),
            Some("容器")
        );

        file.rule[2].official_status = Some("不可回收".into());
        let answer = file.resolve_guidance(q).unwrap().pop().unwrap();
        assert_eq!(answer.catalog_relation, Some(CatalogRelation::Exception));
        assert_eq!(answer.rule.stream, "check");
        file.rule[2].official_status = None;
        for rule in &mut file.rule[..2] {
            rule.stream = "check".into();
            rule.action_kind = "consult".into();
            rule.guide_choice = Some("local-confirmation".into());
        }
        let answer = file.resolve_guidance(q).unwrap().pop().unwrap();
        assert_eq!(answer.catalog_relation, Some(CatalogRelation::EvidenceOnly));
        assert_eq!(answer.rule.instructions.en, file.rule[2].instructions.en);
        assert_eq!(answer.rule.source_url, file.rule[2].source_url);
        assert_eq!(answer.rule.stream, "check");
        assert_eq!(answer.rule.action_kind, "consult");
        assert!(answer.rule.guide_choice.is_none());
        file.rule[2].published_handoff = true;
        assert_eq!(
            file.resolve_guidance(q).unwrap()[0].catalog_relation,
            Some(CatalogRelation::LocalOnly)
        );
        let choice = &mut file.rule[2];
        choice.catalog = false;
        choice.listed = true;
        choice.published_handoff = false;
        choice.guide_choice = Some("contractor-paint".into());
        choice.condition = Some("other-paint".into());
        choice.condition_names = Some(Localized {
            zh: "工程廢漆".into(),
            en: "Paint from a contractor".into(),
        });
        choice.instructions = Localized {
            zh: "請委託合法清除機構安排清運。".into(),
            en: "Arrange collection with a licensed waste contractor.".into(),
        };
        let selected = RuleQuery {
            condition: Some("other-paint"),
            ..q
        };
        let answer = file.resolve_guidance(selected).unwrap().pop().unwrap();
        assert_eq!(answer.catalog_relation, Some(CatalogRelation::LocalOnly));
        assert_eq!(answer.rule.source_url, file.rule[2].source_url);
        assert_eq!(answer.rule.instructions.en, file.rule[2].instructions.en);
        assert!(answer.catalog_evidence.is_none());
    }
);

parity_test!(open_material_guidance_is_completed_without_a_conflict, {
    use trash_core::rules::CatalogRelation::{Agreement, EvidenceOnly, Exception, LocalOnly};
    let mut file = city();
    let mut guide = file.rule[0].clone();
    guide.guide_choice = Some("national-hard-scraps".into());
    guide.stream = "check".into();
    guide.action_kind = "consult".into();
    guide.action_url = guide.source_url.clone();
    guide.days.clear();
    guide.effective_from = None;
    let mut row = guide.clone();
    row.guide_choice = None;
    row.catalog = true;
    row.instructions.zh = "先向本地清潔隊確認交付時間。".into();
    let item = guide.item.clone();
    let relation = |rules: &RuleFile| {
        rules.resolve_guidance(query(&item)).unwrap()[0]
            .catalog_relation
            .unwrap()
    };
    file.rule = vec![
        guide.clone(),
        Rule {
            comparison_only: true,
            ..guide
        },
        row,
    ];
    assert_eq!(relation(&file), EvidenceOnly);

    file.rule[2].stream = "food".into();
    file.rule[2].action_kind = "pickup".into();
    file.rule[2].pickup_stream = Some("food".into());
    assert_eq!(relation(&file), LocalOnly);
    file.rule[1].stream = "food".into();
    assert_eq!(
        relation(&file),
        LocalOnly,
        "the guide left the handoff open"
    );
    file.rule[2].action_kind = "consult".into();
    file.rule[2].pickup_stream = None;
    assert_eq!(
        relation(&file),
        Agreement,
        "wording alone cannot change a handoff"
    );

    file.rule[2].published_handoff = true;
    assert_eq!(
        relation(&file),
        LocalOnly,
        "the source supplies qualified handling"
    );
    file.rule[1].published_handoff = true;
    assert_eq!(relation(&file), Agreement);
    file.rule[1].action_kind = "pickup".into();
    file.rule[1].published_handoff = false;
    file.rule[2].stream = "check".into();
    file.rule[2].action_url = "https://example.org/optional-shop".into();
    let answer = file.resolve_guidance(query(&item)).unwrap().pop().unwrap();
    assert_eq!(answer.catalog_relation, Some(EvidenceOnly));
    assert_eq!(answer.rule.action_kind, "pickup");
    assert_eq!(answer.rule.stream, "food");
    assert_eq!(
        answer.catalog_evidence.unwrap().action_url,
        "https://example.org/optional-shop"
    );
    file.rule[2].restricts_pickup = true;
    assert_eq!(
        relation(&file),
        Exception,
        "the source expressly rules out routine pickup"
    );
    file.rule[2].restricts_pickup = false;
    file.rule[2].stream = "food".into();
    for rule in &mut file.rule[1..] {
        rule.published_handoff = false;
        rule.action_kind = "pickup".into();
        rule.pickup_stream = Some("food".into());
    }
    file.rule[2].days = vec![2, 4];
    assert_eq!(
        relation(&file),
        LocalOnly,
        "the guide gave no collection days"
    );
    file.rule[1].days = vec![2];
    assert_eq!(
        relation(&file),
        LocalOnly,
        "the local schedule adds Thursday"
    );
    file.rule[1].days = vec![3, 4];
    assert_eq!(
        relation(&file),
        Exception,
        "the city does not collect on Wednesday"
    );
    file.rule[1].days.clear();
    file.rule[2].days.clear();
    file.rule[2].pickup_stream = Some("general".into());
    assert_eq!(relation(&file), Exception);
});
