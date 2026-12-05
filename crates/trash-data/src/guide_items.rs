//! Build compact item-to-guide links once, while the dictionary and sources are available.
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use trash_core::{Localized, SearchIndex};

#[derive(Default, Deserialize)]
pub struct Classification {
    pub tags: Vec<String>,
    #[serde(default)]
    pub match_tags: Vec<String>,
    #[serde(default)]
    pub match_materials: Vec<String>,
    #[serde(default)]
    pub material_excludes_tags: Vec<String>,
    pub stream: Option<String>,
    pub pickup_stream: Option<String>,
    pub action_kind: Option<String>,
    #[serde(default)]
    pub published_handoff: bool,
    pub district: Option<String>,
    pub condition: Option<String>,
    pub condition_names: Option<Localized<String>>,
    #[serde(default)]
    pub listed_items: Vec<String>,
    #[serde(default)]
    pub items: Vec<String>,
}

#[derive(Serialize)]
pub struct Binding {
    choice: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    listed: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    matched: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    otherwise: Vec<String>,
}

pub type ExplicitItems = BTreeMap<String, BTreeSet<Option<String>>>;

pub type Bindings = BTreeMap<String, Vec<Binding>>;

impl Classification {
    pub fn validate(&self, leaf: bool) -> Result<()> {
        let populated = !self.listed_items.is_empty()
            || !self.items.is_empty()
            || !self.match_tags.is_empty()
            || !self.match_materials.is_empty();
        ensure!(
            self.condition.is_some() == self.condition_names.is_some()
                && self
                    .condition_names
                    .as_ref()
                    .is_none_or(|s| !s.en.trim().is_empty() && !s.zh.trim().is_empty()),
            "expected a bilingual condition"
        );
        ensure!(
            self.action_kind
                .as_deref()
                .is_none_or(|a| matches!(a, "pickup" | "dropoff" | "booking" | "consult")),
            "unknown handoff"
        );
        ensure!(
            self.stream
                .as_deref()
                .is_none_or(|s| matches!(s, "general" | "recycling" | "bulky" | "food" | "check")),
            "unknown stream"
        );
        ensure!(
            self.pickup_stream.as_deref().is_none_or(|s| {
                leaf && self.stream.is_some()
                    && self.action_kind.as_deref().unwrap_or("pickup") == "pickup"
                    && trash_core::rules::is_pickup_stream(s)
            }),
            "invalid pickup service"
        );
        ensure!(
            !populated || (leaf && self.stream.is_some()),
            "item assignments need a final guide choice with a stream"
        );
        ensure!(
            !self.published_handoff || (leaf && self.stream.is_some()),
            "a published handoff needs a final guide choice with a stream"
        );
        Ok(())
    }
}

// The key retains township and condition alternatives. Within the same scope, an
// explicitly listed item wins over a material inference, then over the national guide.
type ItemScope<'a> = (&'a str, Option<&'a str>, Option<&'a str>);

#[derive(Default)]
pub struct Matches<'a> {
    slots: BTreeMap<ItemScope<'a>, (u8, &'a str, bool)>,
}

impl<'a> Matches<'a> {
    pub fn add_tags(
        &mut self,
        id: &'a str,
        rule: &'a Classification,
        index: &'a SearchIndex,
        local: bool,
    ) -> Result<()> {
        self.add_members(id, rule, index, local, false)
    }

    pub fn add(
        &mut self,
        id: &'a str,
        rule: &'a Classification,
        index: &'a SearchIndex,
        local: bool,
    ) -> Result<()> {
        self.add_members(id, rule, index, local, true)
    }

    fn add_members(
        &mut self,
        id: &'a str,
        rule: &'a Classification,
        index: &'a SearchIndex,
        local: bool,
        include_named: bool,
    ) -> Result<()> {
        let mut members = BTreeMap::new();
        if !rule.match_tags.is_empty() || !rule.match_materials.is_empty() {
            for item in index.items() {
                if rule.match_tags.iter().any(|tag| item.tags.contains(tag))
                    || !rule
                        .material_excludes_tags
                        .iter()
                        .any(|tag| item.tags.contains(tag))
                        && rule
                            .match_materials
                            .iter()
                            .any(|material| item.materials.contains(material))
                {
                    members.insert(item.id.as_str(), 0);
                }
            }
        }
        if include_named {
            for member in &rule.items {
                let item = index
                    .item(member)
                    .with_context(|| format!("unknown item {member} on guide choice {id}"))?;
                ensure!(
                    rule.tags
                        .iter()
                        .chain(&rule.match_tags)
                        .chain(&rule.match_materials)
                        .any(|topic| item.tags.contains(topic) || item.materials.contains(topic)),
                    "no shared item or guide tag explains the inference for {member} on {id}"
                );
                members.insert(member.as_str(), 1);
            }
            for member in &rule.listed_items {
                members.insert(member.as_str(), 2);
            }
        }
        for (member, specificity) in members {
            ensure!(
                index.item(member).is_some(),
                "unknown item {member} on guide choice {id}"
            );
            let key = (member, rule.district.as_deref(), rule.condition.as_deref());
            let rank = if local { 3 + specificity } else { specificity };
            if let Some(&(old_rank, other, _)) = self.slots.get(&key) {
                if old_rank == rank {
                    bail!("conflicting guide choices {other} and {id} for {key:?}");
                }
                if old_rank > rank {
                    continue;
                }
            }
            self.slots.insert(key, (rank, id, specificity == 2));
        }
        Ok(())
    }

    pub fn finish(
        self,
        explicit: &ExplicitItems,
        complete_conditions: &[String],
        index: &SearchIndex,
        allow_confirmation: &BTreeSet<String>,
    ) -> Result<Vec<Binding>> {
        let mut assigned: BTreeSet<_> = explicit.keys().cloned().collect();
        let mut citywide = assigned.clone();
        let mut by_choice: BTreeMap<&str, Binding> = BTreeMap::new();
        let local: BTreeSet<_> = self
            .slots
            .iter()
            .filter_map(|((item, district, condition), (rank, _, _))| {
                (*rank >= 3 && district.is_none()).then_some((*item, *condition))
            })
            .collect();
        let mut local_counts = BTreeMap::new();
        for &(item, _) in &local {
            *local_counts.entry(item).or_insert(0) += 1;
        }
        for item in complete_conditions {
            ensure!(
                local
                    .iter()
                    .filter(|(i, c)| *i == item && c.is_some())
                    .count()
                    >= 2,
                "complete_conditions requires at least two local alternatives for {item}"
            );
        }
        for ((item, district, condition), (rank, choice, listed)) in self.slots {
            // A citywide material ruling replaces the whole national entry. Where
            // the city names a condition, keep national advice for its other branch.
            let already_listed = explicit.get(item).is_some_and(|conditions| {
                district.is_none()
                    && (rank < 3
                        || condition.is_none()
                        || conditions.contains(&None)
                        || conditions.iter().any(|c| c.as_deref() == condition))
            });
            if already_listed
                || (rank < 3
                    && (local.contains(&(item, None))
                        || complete_conditions.iter().any(|i| i == item)
                        || (condition.is_none()
                            && local_counts.get(item).copied().unwrap_or(0) > 1)))
            {
                continue;
            }
            assigned.insert(item.to_string());
            if district.is_none() {
                citywide.insert(item.to_string());
            }
            let binding = by_choice.entry(choice).or_insert_with(|| Binding {
                choice: choice.to_owned(),
                listed: vec![],
                matched: vec![],
                otherwise: vec![],
            });
            if rank < 3 && condition.is_none() && local_counts.contains_key(item) {
                binding.otherwise.push(item.to_string());
            } else if listed {
                binding.listed.push(item.to_string());
            } else {
                binding.matched.push(item.to_string());
            }
        }
        let missing: Vec<_> = index
            .items()
            .iter()
            .filter(|i| !assigned.contains(&i.id) && !allow_confirmation.contains(&i.id))
            .map(|i| i.id.as_str())
            .collect();
        ensure!(
            missing.is_empty(),
            "missing item verdicts: {}",
            missing.join(", ")
        );
        // A directory can identify an object without establishing a handoff in
        // every city. A district-specific ruling still needs a citywide fallback.
        let unmatched: Vec<_> = allow_confirmation.difference(&citywide).cloned().collect();
        if !unmatched.is_empty() {
            by_choice.insert(
                "local-confirmation",
                Binding {
                    choice: "local-confirmation".into(),
                    matched: unmatched,
                    listed: vec![],
                    otherwise: vec![],
                },
            );
        }
        Ok(by_choice.into_values().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use trash_core::{Item, ZhuyinConfig};

    #[test]
    fn a_new_item_inherits_tag_rules_but_a_named_exception_wins() {
        let fruit: Item = toml::from_str(include_str!("../../../data/items/guava.toml")).unwrap();
        let item = |id: &str, tags: &[&str]| Item {
            id: id.to_string(),
            tags: tags.iter().map(|tag| tag.to_string()).collect(),
            ..fruit.clone()
        };
        let index = SearchIndex::new(
            vec![
                item("new-fruit", &["food", "soft-fruit"]),
                item("named-fruit", &["food", "soft-fruit"]),
                item("new-leaves", &["food", "raw-leaves"]),
                item("peel", &["food", "fruit-peel"]),
            ],
            ZhuyinConfig::default(),
        )
        .unwrap();
        let national = Classification {
            match_tags: vec!["food".into()],
            ..Default::default()
        };
        let local = Classification {
            tags: vec!["food".into()],
            match_tags: vec!["soft-fruit".into(), "raw-leaves".into()],
            ..Default::default()
        };
        let named = Classification {
            listed_items: vec!["named-fruit".into()],
            ..Default::default()
        };
        let mut matches = Matches::default();
        matches
            .add("national-food", &national, &index, false)
            .unwrap();
        matches.add("fresh-produce", &local, &index, true).unwrap();
        matches
            .add("local-exception", &named, &index, true)
            .unwrap();
        let by_choice: BTreeMap<_, _> = matches
            .finish(&ExplicitItems::new(), &[], &index, &BTreeSet::new())
            .unwrap()
            .into_iter()
            .map(|row| (row.choice.clone(), row))
            .collect();
        assert_eq!(
            by_choice["fresh-produce"].matched,
            ["new-fruit", "new-leaves"]
        );
        assert_eq!(by_choice["local-exception"].listed, ["named-fruit"]);
        assert_eq!(by_choice["national-food"].matched, ["peel"]);

        let wrong_material = Classification {
            tags: vec!["plastic".into()],
            items: vec!["new-fruit".into()],
            ..Default::default()
        };
        assert!(Matches::default()
            .add("plastic-container", &wrong_material, &index, true)
            .is_err());
    }
}
