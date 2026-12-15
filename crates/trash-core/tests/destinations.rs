use trash_core::destination::{Destination, Kind};

#[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
#[cfg_attr(not(target_arch = "wasm32"), test)]
fn public_destination_is_strictly_scoped_and_round_trips() {
    let value = Destination {
        area: "yilan".into(),
        kind: Kind::Facility,
        id: "市民廣場-1".into(),
        date: Some("2026-12-04".into()),
        stream: Some("general".into()),
        language: Some("en".into()),
        district: Some("宜蘭市".into()),
        item: None,
        condition: None,
        village: None,
        days: None,
    };
    let url = value.public_url().unwrap();
    assert_eq!(Destination::from_url(&url), Some(value.clone()));
    let browser = value.web_fragment().unwrap();
    assert!(browser.starts_with("/#trucks?area=yilan&facility="));
    assert!(browser
        .ends_with("&date=2026-12-04&stream=general&lang=en&district=%E5%AE%9C%E8%98%AD%E5%B8%82"));
    assert!(Destination::from_url(
        &url.replace("elise-wait.chosenconcept.workers.dev", "unrelated.test")
    )
    .is_none());
    assert!(Destination::from_url(&url.replace("2026-12-04", "2026-02-30")).is_none());
    assert!(Destination::from_url(&format!("{url}&date=2026-12-04")).is_none());
    assert!(!Destination::from_url(&format!("{url}&token=ignored"))
        .unwrap()
        .public_url()
        .unwrap()
        .contains("token"));
    for (kind, id, hash) in [
        (
            Kind::Item,
            "bamboo-shoot-husk",
            "/#guide?area=yilan&item=bamboo-shoot-husk",
        ),
        (Kind::Route, "tp-route", "/#trucks?area=yilan&line=tp-route"),
    ] {
        let mut share = value.clone();
        share.kind = kind;
        share.id = id.into();
        if kind == Kind::Item {
            share.stream = None;
        }
        assert_eq!(
            Destination::from_url(&share.public_url().unwrap()),
            Some(share.clone())
        );
        assert!(share.web_fragment().unwrap().starts_with(hash));
    }
}

#[test]
fn contextual_handoffs_reopen_with_the_same_filters() {
    let base = "https://elise-wait.chosenconcept.workers.dev/open";
    for (path, view) in [
        ("agenda/day", "schedule"),
        ("places/schedule", "trucks"),
        ("places/clothing_bins", "clothing-bins"),
    ] {
        let url = format!("{base}/changhua/{path}?date=2026-12-12&item=bulb&condition=used&village=west&days=2%2C4");
        let dest = Destination::from_url(&url).unwrap();
        assert_eq!(
            Destination::from_url(&dest.public_url().unwrap()),
            Some(dest.clone())
        );
        let fallback = dest.web_fragment().unwrap();
        assert!(fallback.starts_with(&format!("/#{view}?area=changhua&date=2026-12-12")));
        assert_eq!(
            Destination::from_url(&format!(
                "https://{}{fallback}",
                trash_core::destination::HOST
            )),
            Some(dest)
        );
        assert!(fallback.ends_with("item=bulb&condition=used&village=west&days=2%2C4"));
    }
    for invalid in [
        "agenda/unknown",
        "places/other",
        "places/schedule?days=8",
        "item/bulb?item=other",
    ] {
        assert!(Destination::from_url(&format!("{base}/changhua/{invalid}")).is_none());
    }
}
