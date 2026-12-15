use trash_mobile::record_reminder_occurrence;

fn occurrence(pickup: u64) -> String {
    format!("abcd1234-abcd-1234-abcd-abcd12341234:{pickup}")
}

#[test]
fn reminder_history_rejects_malformed_occurrences_and_bounds_recent_taps() {
    let mut history = Vec::new();
    for pickup in 1..=130 {
        history = record_reminder_occurrence(occurrence(pickup), history).unwrap();
    }
    assert_eq!(history.len(), 128);
    assert_eq!(history[0], occurrence(3));
    assert!(record_reminder_occurrence(occurrence(4), history.clone()).is_none());
    assert!(record_reminder_occurrence(occurrence(0), history.clone()).is_none());
    assert!(record_reminder_occurrence("unvalidated:123".into(), history.clone()).is_none());
    assert!(record_reminder_occurrence(format!("{}:2", occurrence(4)), history.clone()).is_none());
    assert_eq!(
        record_reminder_occurrence(occurrence(1), history)
            .unwrap()
            .last(),
        Some(&occurrence(1))
    );
}
