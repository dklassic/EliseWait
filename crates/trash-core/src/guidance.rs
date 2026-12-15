//! Expand released municipal guidance and resolve an item's published handoff.
use crate::{
    calendar::{Calendar, DailyRoutes},
    item_days::{item_plan, PickupContext, Plan},
    rules::{LocalDate, ResolvedRule, Rule, RuleFile, RuleQuery},
    Item, Localized, SearchIndex,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Mutex, OnceLock},
};
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Deserialize, Serialize)]
pub struct Area {
    pub id: String,
    pub name_en: String,
    pub name_zh: String,
    pub tracker_url: String,
    pub item_lookup_url: Option<String>,
    pub schedule: Option<bool>,
    pub guide_url: Option<String>,
    pub authority_url: Option<String>,
    pub item_catalog: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clothing_bins_url: Option<String>,
}

impl Area {
    pub fn guidance_url(&self) -> &str {
        self.guide_url
            .as_deref()
            .or(self.authority_url.as_deref())
            .unwrap_or(&self.tracker_url)
    }
}

#[derive(Deserialize)]
pub struct Choice {
    pub id: String,
    pub parent: Option<String>,
    pub label: Option<Localized<String>>,
    pub stream: Option<String>,
    pub guidance: Option<Localized<String>>,
    pub source_url: String,
    pub action: Option<String>,
    pub action_district: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    action_kind: Option<String>,
    pub district: Option<String>,
    pub condition: Option<String>,
    condition_names: Option<Localized<String>>,
    pub pickup_stream: Option<String>,
    #[serde(default)]
    published_handoff: bool,
    #[serde(default)]
    pub match_tags: Vec<String>,
}

#[derive(Deserialize)]
struct Binding {
    choice: String,
    #[serde(default)]
    otherwise: Vec<String>,
    #[serde(default)]
    listed: Vec<String>,
    #[serde(default)]
    matched: Vec<String>,
}

#[derive(Deserialize)]
struct GuideDates {
    reviewed: LocalDate,
    verdicts_from: LocalDate,
}

#[derive(Deserialize)]
pub struct Catalog {
    pub area: String,
    pub evidence: Vec<Rule>,
    #[serde(default)]
    pub local_groups: Vec<Item>,
}

#[derive(Deserialize)]
struct ClothingBinsGuide {
    source_url: String,
}

#[derive(Deserialize)]
pub struct Guide {
    #[serde(default)]
    pub pickup_services: BTreeMap<String, BTreeMap<String, Vec<crate::visits::PickupAction>>>,
    pub areas: Vec<Area>,
    clothing_bins: Option<ClothingBinsGuide>,
    #[serde(default)]
    pub cleaning_teams: BTreeMap<String, BTreeMap<String, Vec<String>>>,
    #[serde(default)]
    pub sorting_help: BTreeMap<String, String>,
    #[serde(default)]
    pub authored_item_ids: BTreeSet<String>,
    pub repository: Option<String>,
    national_choices: Vec<Choice>,
    national_verdicts_from: LocalDate,
    sorting_guides: BTreeMap<String, Vec<Choice>>,
    guide_dates: BTreeMap<String, GuideDates>,
    guide_bindings: BTreeMap<String, Vec<Binding>>,
    #[serde(default)]
    tag_bindings: BTreeMap<String, Vec<Binding>>,
    rules: BTreeMap<String, RuleFile>,
    #[serde(default)]
    district_names: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default)]
    calendars: BTreeMap<String, Calendar>,
    #[serde(default)]
    daily_routes: BTreeMap<String, DailyRoutes>,
    #[serde(default)]
    tags: BTreeMap<String, Localized<String>>,
    #[serde(default)]
    item_redirects: BTreeMap<String, String>,
    #[serde(default)]
    item_variants: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    item_members: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    source_groups: Vec<Item>,
}

pub struct Sorting {
    pub index: SearchIndex,
    pub areas: Vec<Area>,
    pub tags: BTreeMap<String, Localized<String>>,
    pub district_names: BTreeMap<String, BTreeMap<String, String>>,
    pub calendars: BTreeMap<String, Calendar>,
    pub daily_routes: BTreeMap<String, DailyRoutes>,
    pub guide: Guide,
    municipalities: BTreeMap<String, MunicipalSource>,
    redirects: BTreeMap<String, String>,
    variants: BTreeMap<String, Vec<String>>,
    members: BTreeMap<String, Vec<String>>,
    groups: BTreeMap<String, Item>,
    groups_by_name: BTreeMap<String, Vec<String>>,
}

struct MunicipalSource {
    area: usize,
    catalog: Mutex<Option<Catalog>>,
    rules: OnceLock<Result<Municipality, String>>,
}

struct Municipality {
    file: RuleFile,
    by_item: BTreeMap<String, RuleFile>,
    choices: BTreeMap<String, Vec<String>>,
    groups: BTreeMap<String, Item>,
}

pub struct Verdict<'a> {
    pub item: &'a Item,
    pub candidates: Vec<ResolvedRule<'a>>,
    pub selected_condition: Option<String>,
    pub matched_tags: Vec<String>,
    pub variants: Vec<&'a Item>,
    pub plan: Plan,
}

impl Guide {
    fn expand(&self, area: &Area, catalog: Option<Catalog>) -> Result<Municipality, String> {
        let dates = self
            .guide_dates
            .get(&area.id)
            .ok_or("missing guide dates")?;
        let local = self
            .sorting_guides
            .get(&area.id)
            .ok_or("missing municipal guide")?;
        let bindings = self
            .guide_bindings
            .get(&area.id)
            .ok_or("missing municipal bindings")?;
        let confirmation = Choice {
            id: "local-confirmation".into(),
            parent: None,
            label: None,
            stream: Some("check".into()),
            guidance: Some(Localized {
                en: "Confirm the item's material and handoff with the local cleaning team.".into(),
                zh: "請向當地清潔隊確認這項物品的材質分類與交付方式。".into(),
            }),
            source_url: area.guidance_url().into(),
            action: None,
            action_district: None,
            tags: Vec::new(),
            action_kind: Some("consult".into()),
            district: None,
            condition: None,
            condition_names: None,
            pickup_stream: None,
            published_handoff: false,
            match_tags: Vec::new(),
        };
        let choices: BTreeMap<_, _> = std::iter::once(&confirmation)
            .chain(&self.national_choices)
            .chain(local)
            .map(|choice| (choice.id.as_str(), choice))
            .collect();
        let mut file = self.rules.get(&area.id).cloned().unwrap_or(RuleFile {
            schema_version: 1,
            area: area.id.clone(),
            reviewed: dates.reviewed,
            covers_subareas: false,
            rule: Vec::new(),
        });
        file.reviewed = dates.reviewed;
        let mut groups = BTreeMap::new();
        if let Some(catalog) = catalog {
            if catalog.area != area.id {
                return Err("catalog belongs to another municipality".into());
            }
            file.rule
                .extend(catalog.evidence.into_iter().map(|mut rule| {
                    rule.catalog = true;
                    rule
                }));
            groups.extend(
                catalog
                    .local_groups
                    .into_iter()
                    .map(|item| (item.id.clone(), item)),
            );
        }
        let expand = |binding: &Binding, comparison_only: bool| -> Result<Vec<Rule>, String> {
            let choice = choices
                .get(binding.choice.as_str())
                .ok_or("unknown guide choice")?;
            let stream = choice
                .stream
                .as_ref()
                .ok_or("bound choice lacks a stream")?;
            let guidance = choice
                .guidance
                .as_ref()
                .ok_or("bound choice lacks guidance")?;
            let action = choice.action_kind.as_deref().unwrap_or_else(|| {
                if choice.action.as_deref() == Some("bulky") {
                    "booking"
                } else {
                    "pickup"
                }
            });
            let effective_from = if choice.id.starts_with("national-") {
                self.national_verdicts_from
            } else {
                dates.verdicts_from
            };
            Ok(binding
                .otherwise
                .iter()
                .map(|item| (item, false, true))
                .chain(binding.listed.iter().map(|item| (item, true, false)))
                .chain(binding.matched.iter().map(|item| (item, false, false)))
                .map(|(item, listed, otherwise)| Rule {
                    item: item.clone(),
                    guide_choice: Some(choice.id.clone()),
                    listed,
                    comparison_only,
                    district: choice.district.clone(),
                    covers_subareas: Some(true),
                    effective_from: Some(effective_from),
                    stream: stream.clone(),
                    pickup_stream: choice.pickup_stream.clone(),
                    instructions: guidance.clone(),
                    action_kind: action.into(),
                    action_url: if action == "pickup" {
                        area.tracker_url.clone()
                    } else {
                        choice.source_url.clone()
                    },
                    source_url: choice.source_url.clone(),
                    published_handoff: choice.published_handoff,
                    condition: if otherwise {
                        Some("other-condition".into())
                    } else {
                        choice.condition.clone()
                    },
                    condition_names: if otherwise {
                        Some(Localized {
                            en: "Other condition or material".into(),
                            zh: "其他狀況或材質".into(),
                        })
                    } else {
                        choice.condition_names.clone()
                    },
                    ..Rule::default()
                })
                .collect())
        };
        for binding in bindings {
            file.rule.extend(expand(binding, false)?);
        }
        let named: BTreeSet<_> = file
            .rule
            .iter()
            .filter(|rule| rule.guide_choice.is_none() || rule.listed)
            .map(|rule| rule.item.clone())
            .collect();
        for binding in self.tag_bindings.get(&area.id).into_iter().flatten() {
            file.rule.extend(
                expand(binding, true)?
                    .into_iter()
                    .filter(|row| named.contains(&row.item)),
            );
        }
        let mut by_item = BTreeMap::new();
        let rules = std::mem::take(&mut file.rule);
        for rule in rules {
            by_item
                .entry(rule.item.clone())
                .or_insert_with(|| file.clone())
                .rule
                .push(rule);
        }
        for rules in by_item.values() {
            rules.validate()?;
        }
        Ok(Municipality {
            file,
            by_item,
            choices: choices
                .into_iter()
                .map(|(id, choice)| (id.into(), choice.match_tags.clone()))
                .collect(),
            groups,
        })
    }
}

impl Sorting {
    pub fn clothing_recycling_map(&self) -> Option<&str> {
        self.guide
            .clothing_bins
            .as_ref()
            .map(|guide| guide.source_url.as_str())
    }

    pub fn new(
        index: SearchIndex,
        mut guide: Guide,
        mut catalogs: BTreeMap<String, Catalog>,
    ) -> Result<Self, String> {
        if guide.areas.is_empty() {
            return Err("empty municipality list".into());
        }
        let mut municipalities = BTreeMap::new();
        for (position, area) in guide.areas.iter().enumerate() {
            let catalog = catalogs.remove(&area.id);
            if area.item_catalog.is_some() && catalog.is_none() {
                return Err(format!("missing municipal catalog for {}", area.id));
            }
            if !guide.guide_dates.contains_key(&area.id)
                || !guide.sorting_guides.contains_key(&area.id)
                || !guide.guide_bindings.contains_key(&area.id)
            {
                return Err(format!("missing municipal guidance for {}", area.id));
            }
            if municipalities
                .insert(
                    area.id.clone(),
                    MunicipalSource {
                        area: position,
                        catalog: Mutex::new(catalog),
                        rules: OnceLock::new(),
                    },
                )
                .is_some()
            {
                return Err(format!("duplicate municipality {}", area.id));
            }
        }
        if !catalogs.is_empty() {
            return Err("unexpected municipal catalog".into());
        }
        let groups: BTreeMap<_, _> = std::mem::take(&mut guide.source_groups)
            .into_iter()
            .map(|item| (item.id.clone(), item))
            .collect();
        let mut groups_by_name = BTreeMap::<String, Vec<String>>::new();
        for (group, members) in &guide.item_members {
            let item = groups.get(group).ok_or("missing item group")?;
            for name in [&item.names.en, &item.names.zh] {
                let ids = groups_by_name.entry(group_key(name)).or_default();
                for id in members {
                    if !ids.contains(id) {
                        ids.push(id.clone());
                    }
                }
            }
        }
        Ok(Self {
            index,
            areas: std::mem::take(&mut guide.areas),
            tags: std::mem::take(&mut guide.tags),
            district_names: std::mem::take(&mut guide.district_names),
            calendars: std::mem::take(&mut guide.calendars),
            daily_routes: std::mem::take(&mut guide.daily_routes),
            municipalities,
            redirects: std::mem::take(&mut guide.item_redirects),
            variants: std::mem::take(&mut guide.item_variants),
            members: std::mem::take(&mut guide.item_members),
            groups,
            groups_by_name,
            guide,
        })
    }

    pub fn guide_choices(&self, area: &str) -> &[Choice] {
        self.guide
            .sorting_guides
            .get(area)
            .map(Vec::as_slice)
            .unwrap_or_default()
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<(&Item, bool, String)> {
        if query.trim().is_empty() || query.chars().take(161).count() > 160 {
            return Vec::new();
        }
        if let Some(ids) = self.groups_by_name.get(&group_key(query)) {
            return ids
                .iter()
                .take(limit)
                .filter_map(|id| self.index.item(id))
                .map(|item| (item, false, query.to_owned()))
                .collect();
        }
        self.index
            .search(query, limit)
            .into_iter()
            .filter_map(|hit| {
                self.index
                    .item(&hit.item_id)
                    .map(|item| (item, hit.kind.is_suggestion(), hit.matched_term))
            })
            .collect()
    }

    pub fn group_members(&self, id: &str) -> &[String] {
        self.members.get(id).map(Vec::as_slice).unwrap_or_default()
    }

    fn municipality(&self, area: &str) -> Result<&Municipality, String> {
        let source = self
            .municipalities
            .get(area)
            .ok_or("unknown municipality")?;
        // Catalog evidence is retained in one form. Expand the selected area's
        // verdict rules on first use, outside the UI thread.
        source
            .rules
            .get_or_init(|| {
                let catalog = source
                    .catalog
                    .lock()
                    .map_err(|_| "municipal catalog unavailable")?
                    .take();
                self.guide.expand(&self.areas[source.area], catalog)
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    pub fn item(&self, area: &str, id: &str) -> Option<&Item> {
        let id = self.redirects.get(id).map(String::as_str).unwrap_or(id);
        self.municipality(area)
            .ok()
            .and_then(|m| m.groups.get(id))
            .or_else(|| self.index.item(id))
            .or_else(|| self.groups.get(id))
    }

    pub fn catalog_photos(
        &self,
        area: &str,
        item: &str,
        date: LocalDate,
    ) -> Result<Vec<(&Rule, &crate::rules::CatalogPhoto)>, String> {
        let city = self.municipality(area)?;
        let mut seen = BTreeSet::new();
        let mut photos = Vec::new();
        for row in city
            .by_item
            .get(item)
            .into_iter()
            .flat_map(|f| &f.rule)
            .filter(|r| {
                r.catalog
                    && r.effective_from.is_none_or(|d| d <= date)
                    && r.effective_to.is_none_or(|d| d >= date)
            })
        {
            for photo in &row.photos {
                if seen.insert((&row.source_name, &photo.url)) {
                    photos.push((row, photo));
                }
            }
        }
        Ok(photos)
    }

    pub fn catalog_rows(&self, query: RuleQuery<'_>) -> Result<Vec<ResolvedRule<'_>>, String> {
        let area = self.municipality(query.area)?;
        area.by_item
            .get(query.item)
            .unwrap_or(&area.file)
            .resolve_guidance(query)
    }

    pub fn verdict(&self, query: RuleQuery<'_>) -> Result<Option<Verdict<'_>>, String> {
        let municipality = self.municipality(query.area)?;
        let Some(item) = self.item(query.area, query.item) else {
            return Ok(None);
        };
        let query = RuleQuery {
            item: &item.id,
            ..query
        };
        let mut candidates = municipality
            .by_item
            .get(&item.id)
            .unwrap_or(&municipality.file)
            .resolve_guidance(query)?;
        let selected_condition = query.condition.map(str::to_owned).or_else(|| {
            let selected = exact_catalog_pickup(&item.names.zh, &candidates)?;
            let selected = candidates.remove(selected);
            let condition = selected.rule.condition.clone();
            candidates = vec![selected];
            condition
        });
        let matched_tags = candidates
            .iter()
            .flat_map(|row| {
                row.rule
                    .guide_choice
                    .as_ref()
                    .filter(|_| !row.rule.listed)
                    .and_then(|id| municipality.choices.get(id))
                    .into_iter()
                    .flatten()
            })
            .filter(|tag| item.tags.contains(tag))
            .cloned()
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        let mut variants = Vec::new();
        if matches!(candidates.as_slice(), [row] if row.rule.guide_choice.as_deref() == Some("local-confirmation")
            && row.catalog_evidence.is_none() && row.item_evidence.is_none())
        {
            for id in self.variants.get(&item.id).into_iter().flatten() {
                if let Some(variant) = self.verdict(RuleQuery {
                    item: id,
                    condition: None,
                    ..query
                })? {
                    if variant.candidates.iter().any(|row| {
                        let rule = &row.rule;
                        rule.guide_choice.as_deref() != Some("local-confirmation")
                            && (rule.stream != "check"
                                || rule.action_kind != "consult"
                                || rule.published_handoff
                                || rule.official_status.as_deref() == Some("不可回收"))
                    }) {
                        variants.push(variant.item);
                    }
                }
            }
        }
        let next_rule_change = next_rule_change(
            municipality.by_item.get(&item.id),
            item,
            query,
            &candidates,
            selected_condition.as_deref(),
        )?;
        let plan = item_plan(
            &candidates,
            selected_condition.as_deref(),
            PickupContext {
                query,
                calendar: self.calendars.get(query.area),
                routes: self.daily_routes.get(query.area),
                next_rule_change: next_rule_change.map(LocalDate::naive),
            },
        );
        Ok(Some(Verdict {
            item,
            candidates,
            selected_condition,
            matched_tags,
            variants,
            plan,
        }))
    }
}

fn schedule(rule: &Rule) -> Option<(&str, Option<&str>, Option<&str>, Vec<u8>)> {
    let mut days = rule.days.clone();
    days.sort_unstable();
    Some((
        pickup_service(rule)?,
        rule.district.as_deref(),
        rule.village.as_deref(),
        days,
    ))
}

fn next_rule_change(
    file: Option<&RuleFile>,
    item: &Item,
    query: RuleQuery<'_>,
    selected: &[ResolvedRule<'_>],
    condition: Option<&str>,
) -> Result<Option<LocalDate>, String> {
    let Some(file) = file else { return Ok(None) };
    let current = match selected {
        [row] => schedule(&row.rule),
        _ => None,
    };
    let relevant =
        |row: Option<&str>, query: Option<&str>| row.is_none() || query.is_none() || row == query;
    let dates = file
        .rule
        .iter()
        .filter(|row| {
            relevant(row.district.as_deref(), query.district)
                && relevant(row.village.as_deref(), query.village)
                && relevant(row.condition.as_deref(), query.condition)
        })
        .filter_map(|row| row.effective_from)
        .filter(|date| *date > query.date)
        .collect::<BTreeSet<_>>();
    for date in dates {
        if current.is_none() {
            return Ok(Some(date));
        }
        let rows = file.resolve_guidance(RuleQuery { date, ..query })?;
        let preferred = query
            .condition
            .is_none()
            .then(|| exact_catalog_pickup(&item.names.zh, &rows))
            .flatten();
        let one = preferred.and_then(|index| rows.get(index)).or_else(|| {
            if let [row] = rows.as_slice() {
                Some(row)
            } else {
                None
            }
        });
        let next = one
            .filter(|row| {
                row.rule.condition.is_none() || condition.is_some() || preferred.is_some()
            })
            .and_then(|row| schedule(&row.rule));
        if next != current {
            return Ok(Some(date));
        }
    }
    Ok(None)
}

/// The browser only chooses a source-name branch when all candidates share a pickup schedule.
pub fn exact_catalog_pickup(chinese_name: &str, candidates: &[ResolvedRule<'_>]) -> Option<usize> {
    fn source<'a>(row: &'a ResolvedRule<'_>) -> Option<&'a Rule> {
        row.catalog_evidence
            .or_else(|| row.rule.catalog.then_some(row.rule.as_ref()))
    }
    let source_condition = |row: &ResolvedRule<'_>| {
        row.rule
            .condition
            .as_ref()
            .is_some_and(|c| c.starts_with("source-"))
    };
    if !candidates.iter().any(source_condition)
        || !candidates.iter().all(|row| {
            row.rule.condition.is_none() || (source(row).is_some() && source_condition(row))
        })
    {
        return None;
    }
    let first = &candidates.first()?.rule;
    let service = pickup_service(first)?;
    let sorted_days = |rule: &Rule| {
        let mut days = rule.days.clone();
        days.sort_unstable();
        days
    };
    let days = sorted_days(first);
    if !candidates.iter().all(|row| {
        row.rule.stream == first.stream
            && pickup_service(&row.rule) == Some(service)
            && row.rule.district == first.district
            && row.rule.village == first.village
            && sorted_days(&row.rule) == days
    }) {
        return None;
    }
    let mut exact = candidates.iter().enumerate().filter(|(_, row)| {
        source(row).and_then(|rule| rule.source_name.as_deref()) == Some(chinese_name)
    });
    let (index, _) = exact.next()?;
    exact.next().is_none().then_some(index)
}

pub fn pickup_service(rule: &Rule) -> Option<&str> {
    let stream = rule.pickup_stream.as_deref().unwrap_or(&rule.stream);
    (rule.action_kind == "pickup" && crate::rules::is_pickup_stream(stream)).then_some(stream)
}

pub fn group_key(name: &str) -> String {
    name.nfkc()
        .flat_map(char::to_lowercase)
        .filter(|c| !c.is_whitespace())
        .collect()
}
