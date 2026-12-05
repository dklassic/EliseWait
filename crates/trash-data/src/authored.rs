use crate::guide_items::{Bindings, Classification, ExplicitItems, Matches};
use crate::registry::{https, slug, Registry};
use anyhow::{anyhow, ensure, Context, Result};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};
use trash_core::{rules::RuleFile, Item, Localized, SearchIndex, ZhuyinConfig};

fn read<T: DeserializeOwned>(p: &Path) -> Result<T> {
    toml::from_str(&fs::read_to_string(p).with_context(|| p.display().to_string())?)
        .with_context(|| p.display().to_string())
}
fn tomls(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut paths = vec![];
    for file in fs::read_dir(dir)? {
        let path = file?.path();
        if path.extension().is_some_and(|x| x == "toml") {
            paths.push(path);
        }
    }
    paths.sort();
    Ok(paths)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TagCatalog {
    tags: BTreeMap<String, Localized<String>>,
    materials: BTreeMap<String, Localized<String>>,
    component_labels: BTreeMap<String, Localized<String>>,
    material_parents: BTreeMap<String, String>,
}

impl TagCatalog {
    pub fn load() -> Result<Self> {
        let catalog: Self = read(Path::new("data/item-tags.toml"))?;
        ensure!(!catalog.tags.is_empty(), "empty item tag vocabulary");
        ensure!(
            catalog
                .materials
                .keys()
                .all(|key| !catalog.tags.contains_key(key)),
            "overlapping material and tag IDs"
        );
        for key in catalog.material_parents.keys() {
            let mut parents = BTreeSet::new();
            let mut current = key;
            loop {
                ensure!(
                    catalog.materials.contains_key(current) && parents.insert(current),
                    "invalid material hierarchy at {key}"
                );
                let Some(parent) = catalog.material_parents.get(current) else {
                    break;
                };
                current = parent;
            }
        }
        for (tag, label) in catalog
            .tags
            .iter()
            .chain(&catalog.materials)
            .chain(&catalog.component_labels)
        {
            ensure!(
                slug(tag) && !label.en.trim().is_empty() && !label.zh.trim().is_empty(),
                "invalid tag or missing translation for {tag}"
            );
        }
        Ok(catalog)
    }

    pub fn check_item(&self, item: &Item) -> Result<()> {
        ensure!(
            item.tags.iter().all(|id| self.tags.contains_key(id)),
            "unknown item tag"
        );
        ensure!(
            item.materials
                .iter()
                .all(|id| self.materials.contains_key(id)),
            "unknown item material"
        );
        // A form can be known only by its name or the material of one component.
        if item.tags.is_empty() && item.materials.is_empty() {
            return Ok(());
        }
        let topics: Vec<_> = item.tags.iter().chain(&item.materials).cloned().collect();
        self.check(&topics)
    }

    pub fn check(&self, tags: &[String]) -> Result<()> {
        ensure!(!tags.is_empty(), "expected at least one tag");
        let mut seen = BTreeSet::new();
        for tag in tags {
            ensure!(
                self.tags.contains_key(tag) || self.materials.contains_key(tag),
                "unknown topic {tag}"
            );
            ensure!(seen.insert(tag), "duplicate tag {tag}");
        }
        Ok(())
    }
}

pub fn index(catalog: &TagCatalog) -> Result<SearchIndex> {
    let mut items = vec![];
    for p in tomls(Path::new("data/items"))? {
        let item: Item = read(&p)?;
        ensure!(
            slug(&item.id) && p.file_stem().and_then(|v| v.to_str()) == Some(&item.id),
            "item ID must match filename: {}",
            p.display()
        );
        catalog
            .check_item(&item)
            .with_context(|| p.display().to_string())?;
        items.push(item);
    }
    ensure!(!items.is_empty(), "empty dictionary");
    let config: ZhuyinConfig = read(Path::new("data/search/zhuyin.toml"))?;
    SearchIndex::new(items, config).map_err(|e| anyhow!(e))
}

#[derive(Deserialize)]
struct Areas {
    schema_version: u32,
    area: Vec<Area>,
}
#[derive(Deserialize)]
struct Area {
    id: String,
    name_en: String,
    name_zh: String,
    tracker_url: String,
    rules: bool,
    live: bool,
    bins: bool,
    schedule: bool,
    bins_source: Option<String>,
    clothing_bins_source: Option<String>,
    clothing_bins_url: Option<String>,
    schedule_source: Option<String>,
    facilities_source: Option<String>,
    guide_url: Option<String>,
    live_source: Option<String>,
    fallback_live_source: Option<String>,
}
#[derive(Deserialize)]
struct SortingGuide {
    area: String,
    reviewed: trash_core::rules::LocalDate,
    verdicts_from: trash_core::rules::LocalDate,
    #[serde(default)]
    complete_conditions: Vec<String>,
    choice: Vec<Choice>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    id: String,
    parent: Option<String>,
    label: Localized<String>,
    guidance: Option<Localized<String>>,
    source_url: Option<String>,
    action: Option<String>,
    action_district: Option<String>,
    catalog_group: Option<bool>,
    #[serde(flatten)]
    classification: Classification,
}

fn validate_choices(guide: &SortingGuide, catalog: &TagCatalog) -> Result<()> {
    ensure!(!guide.choice.is_empty(), "empty sorting guide");
    ensure!(
        guide.verdicts_from <= guide.reviewed,
        "verdict coverage starts after review"
    );
    let mut by_id = BTreeMap::new();
    let parents: BTreeSet<_> = guide
        .choice
        .iter()
        .filter_map(|c| c.parent.as_deref())
        .collect();
    for choice in &guide.choice {
        let id = choice.id.as_str();
        ensure!(
            choice.catalog_group.is_none() || !choice.classification.listed_items.is_empty(),
            "catalog_group needs named items on {id}"
        );
        catalog
            .check(&choice.classification.tags)
            .with_context(|| format!("topic tags for {id}"))?;
        if !choice.classification.match_tags.is_empty() {
            catalog
                .check(&choice.classification.match_tags)
                .with_context(|| format!("matching tags for {id}"))?;
        }
        ensure!(
            choice
                .classification
                .match_materials
                .iter()
                .all(|id| catalog.materials.contains_key(id))
                && choice
                    .classification
                    .match_tags
                    .iter()
                    .all(|id| catalog.tags.contains_key(id)),
            "invalid material or tag predicate on {id}"
        );
        ensure!(
            choice
                .classification
                .material_excludes_tags
                .iter()
                .all(|id| catalog.tags.contains_key(id))
                && (choice.classification.material_excludes_tags.is_empty()
                    || !choice.classification.match_materials.is_empty()),
            "invalid exclusion on material predicate {id}"
        );
        choice
            .classification
            .validate(choice.guidance.is_some() && !parents.contains(id))
            .with_context(|| format!("classification for {id}"))?;
        ensure!(
            slug(id) && id != "start" && by_id.insert(id, choice).is_none(),
            "invalid or duplicate choice {id}"
        );
        for text in std::iter::once(&choice.label).chain(choice.guidance.as_ref()) {
            ensure!(
                !text.en.trim().is_empty() && !text.zh.trim().is_empty(),
                "missing translation for {id}"
            );
        }
        if let Some(source) = &choice.source_url {
            https(source.split('#').next().unwrap_or_default())?;
        }
        ensure!(
            choice.guidance.is_some() || parents.contains(id),
            "choice {id} has no instructions or next step"
        );
        ensure!(
            choice.guidance.is_none() || choice.source_url.is_some(),
            "missing official source for {id}"
        );
        ensure!(
            matches!(choice.action.as_deref(), None | Some("trucks" | "bulky")),
            "unknown action for {id}"
        );
        if let Some(district) = &choice.action_district {
            ensure!(
                choice.action.as_deref() == Some("bulky") && !district.trim().is_empty(),
                "a service district needs a bulky booking action for {id}"
            );
        }
    }
    for choice in &guide.choice {
        let mut path = BTreeSet::new();
        let mut parent = choice.parent.as_deref();
        while let Some(id) = parent {
            ensure!(path.insert(id), "cycle at choice {id}");
            parent = by_id
                .get(id)
                .with_context(|| format!("unknown parent {id}"))?
                .parent
                .as_deref();
        }
    }
    Ok(())
}

#[derive(serde::Serialize)]
pub struct GuideBindings {
    pub items: Bindings,
    pub tags: Bindings,
}

pub fn validate_rules(
    reg: &Registry,
    index: &SearchIndex,
    catalog: &TagCatalog,
    allow_confirmation: &BTreeSet<String>,
) -> Result<GuideBindings> {
    let areas: Areas = read(Path::new("data/areas.toml"))?;
    ensure!(
        areas.schema_version == 1 && !areas.area.is_empty(),
        "invalid area registry"
    );
    let mut explicit: BTreeMap<String, ExplicitItems> = BTreeMap::new();
    let mut area_ids = BTreeMap::new();
    for area in &areas.area {
        ensure!(
            slug(&area.id) && area_ids.insert(&area.id, area.rules).is_none(),
            "duplicate or invalid area ID"
        );
        ensure!(
            !area.name_en.trim().is_empty() && !area.name_zh.trim().is_empty(),
            "incomplete area name"
        );
        https(&area.tracker_url)?;
        if let Some(guide) = &area.guide_url {
            https(guide)?;
        }
        if let Some(url) = &area.clothing_bins_url {
            https(url)?;
        }
        ensure!(
            area.schedule == area.schedule_source.is_some()
                && area.bins == area.bins_source.is_some()
                && area.live == area.live_source.is_some(),
            "coverage flags and source references disagree for {}",
            area.id
        );
        for (source_id, adapters) in [
            (&area.schedule_source, crate::adapters::SCHEDULE_ADAPTERS),
            (&area.bins_source, &["taipei_bins"][..]),
            (
                &area.clothing_bins_source,
                &[
                    "taipei_clothing_bins",
                    "tainan_clothing_bins",
                    "reviewed_clothing_bins",
                ][..],
            ),
            (&area.facilities_source, &["taipei_facilities"][..]),
        ] {
            if let Some(id) = source_id {
                ensure!(
                    reg.source.iter().any(|s| s.id == *id
                        && s.area == area.name_zh
                        && adapters.contains(&s.adapter.as_str())),
                    "source {id} has the wrong area or record type"
                );
            }
        }
        for id in [&area.live_source, &area.fallback_live_source]
            .into_iter()
            .flatten()
        {
            ensure!(
                reg.source
                    .iter()
                    .any(|s| s.id == *id && s.area == area.name_zh && s.browser_live.is_some()),
                "invalid browser source {id} for {}",
                area.id
            );
        }
    }
    for p in tomls(Path::new("data/rules"))? {
        let set: RuleFile = read(&p)?;
        set.validate()
            .map_err(|e| anyhow!(e))
            .with_context(|| p.display().to_string())?;
        ensure!(
            area_ids.get(&set.area) == Some(&true)
                && p.file_stem().and_then(|v| v.to_str()) == Some(&set.area),
            "invalid rule area in {}",
            p.display()
        );
        let citywide = explicit.entry(set.area.clone()).or_default();
        let mut seen = BTreeSet::new();
        for rule in set.rule {
            let item = index
                .item(&rule.item)
                .with_context(|| format!("orphan rule {} in {}", rule.item, set.area))?;
            catalog
                .check(&rule.tags)
                .with_context(|| format!("tags for {} in {}", rule.item, set.area))?;
            ensure!(
                rule.tags
                    .iter()
                    .all(|tag| item.tags.contains(tag) || item.materials.contains(tag)),
                "rule tags must describe {} in {}",
                rule.item,
                set.area
            );
            if rule.district.is_none()
                && rule.effective_from.is_none()
                && rule.effective_to.is_none()
                && rule.covers_subareas.unwrap_or(set.covers_subareas)
            {
                citywide
                    .entry(rule.item.clone())
                    .or_default()
                    .insert(rule.condition.clone());
            }
            https(&rule.action_url)?;
            https(&rule.source_url)?;
            ensure!(
                seen.insert((
                    rule.item.clone(),
                    rule.district,
                    rule.village,
                    rule.condition,
                    rule.effective_from
                )),
                "duplicate item/locality/condition/effective date"
            );
        }
    }
    let shared: SortingGuide = read(Path::new("data/national-sorting.toml"))?;
    validate_choices(&shared, catalog)?;
    ensure!(
        shared.choice.iter().all(|c| c.id.starts_with("national-")),
        "invalid national choice ID"
    );
    let mut bindings = GuideBindings {
        items: Bindings::new(),
        tags: Bindings::new(),
    };
    let all_ids: BTreeSet<_> = index.items().iter().map(|item| item.id.clone()).collect();
    // Municipal directories also publish whole guide headings as searchable items.
    // Bind the complete bilingual name only; aliases on these headings can name
    // individual examples with different conditions or collection services.
    let mut headings = BTreeMap::new();
    for item in index
        .items()
        .iter()
        .filter(|i| allow_confirmation.contains(&i.id))
    {
        headings
            .entry((&item.names.zh, &item.names.en))
            .and_modify(|entry| *entry = None)
            .or_insert(Some(&item.id));
    }
    for p in tomls(Path::new("data/sorting-guides"))? {
        let mut guide: SortingGuide = read(&p)?;
        ensure!(
            p.file_stem().and_then(|v| v.to_str()) == Some(&guide.area)
                && area_ids.contains_key(&guide.area),
            "unexpected sorting guide {}",
            p.display()
        );
        validate_choices(&guide, catalog).with_context(|| p.display().to_string())?;
        let mut matches = Matches::default();
        let mut tag_matches = Matches::default();
        for choice in &shared.choice {
            matches.add(&choice.id, &choice.classification, index, false)?;
            tag_matches.add_tags(&choice.id, &choice.classification, index, false)?;
        }
        for choice in &mut guide.choice {
            if !choice.classification.listed_items.is_empty()
                && choice.classification.condition.is_none()
                && choice.action_district.is_none()
            {
                if let Some(Some(item)) = headings.get(&(&choice.label.zh, &choice.label.en)) {
                    if !choice.classification.listed_items.contains(item) {
                        choice.classification.listed_items.push((*item).clone());
                    }
                }
            }
            ensure!(
                !choice.id.starts_with("national-"),
                "reserved choice ID {}",
                choice.id
            );
            matches
                .add(&choice.id, &choice.classification, index, true)
                .with_context(|| format!("guide for {}", guide.area))?;
            tag_matches.add_tags(&choice.id, &choice.classification, index, true)?;
        }
        let linked = matches
            .finish(
                explicit.entry(guide.area.clone()).or_default(),
                &guide.complete_conditions,
                index,
                allow_confirmation,
            )
            .with_context(|| format!("guide for {}", guide.area))?;
        let tag_only = tag_matches.finish(&ExplicitItems::new(), &[], index, &all_ids)?;
        bindings.tags.insert(guide.area.clone(), tag_only);
        bindings.items.insert(guide.area, linked);
    }
    for (id, supported) in area_ids {
        ensure!(
            supported && bindings.items.contains_key(id),
            "missing municipal guide or coverage flag for {id}"
        );
    }
    Ok(bindings)
}
