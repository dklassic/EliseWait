//! Resident-facing catalog facets and published handoff evidence.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use trash_core::guidance::group_key;
use trash_core::rules::{LocalDate, Rule};

#[derive(uniffi::Record)]
pub struct CatalogEvidence {
    pub label: String,
    pub url: String,
    pub detail: Option<BilingualText>,
    pub language_note: bool,
}

pub(super) fn extra_evidence(row: &ResolvedRule<'_>) -> Vec<CatalogEvidence> {
    let source = row.catalog_evidence.unwrap_or(row.rule.as_ref());
    let choice = row.rule.guide_choice.as_deref();
    let (zh, en) = if source.scope_source_item.is_some() {
        (
            "依市府品項適用範圍判定",
            "Covered by the municipal entry for this type of item",
        )
    } else if choice == Some("local-confirmation") {
        ("請向當地清潔隊確認", "Confirm with the local cleaning team")
    } else if choice.is_some_and(|id| id.starts_with("national-")) {
        ("依全國指引或回收方案", "From nationwide guidance")
    } else if choice.is_none()
        && row.catalog_relation == Some(trash_core::rules::CatalogRelation::EvidenceOnly)
    {
        ("地方品項說明", "From the municipal item guidance")
    } else if choice.is_none() {
        ("當地品項規則", "Local item rule")
    } else if row.rule.listed {
        ("地方資料明列", "Listed by the local authority")
    } else {
        ("依當地分類指引判定", "Inferred from the local guide")
    };
    let mut evidence = vec![CatalogEvidence {
        label: String::new(),
        url: source.source_url.clone(),
        detail: Some(BilingualText {
            en: en.into(),
            zh: zh.into(),
        }),
        language_note: false,
    }];
    for src in [
        row.item_evidence,
        row.catalog_evidence,
        Some(row.rule.as_ref()),
    ]
    .into_iter()
    .flatten()
    {
        let additional = src.instructions.en != row.rule.instructions.en
            || src.instructions.zh != row.rule.instructions.zh;
        if additional || src.source_language_note {
            evidence.push(CatalogEvidence {
                label: src.source_name.clone().unwrap_or_default(),
                url: src.source_url.clone(),
                detail: additional.then(|| (&src.instructions).into()),
                language_note: src.source_language_note,
            });
        }
        for link in &src.source_links {
            if !evidence.iter().any(|entry| entry.url == link.url) {
                evidence.push(CatalogEvidence {
                    label: link.label.clone(),
                    url: link.url.clone(),
                    detail: None,
                    language_note: false,
                });
            }
        }
        if src.action_kind != "pickup"
            && src.action_url != src.source_url
            && src.action_url != row.rule.action_url
        {
            evidence.push(CatalogEvidence {
                label: src.source_name.clone().unwrap_or_default(),
                url: src.action_url.clone(),
                detail: None,
                language_note: false,
            });
        }
    }
    evidence
}

#[derive(uniffi::Record)]
pub struct CatalogRow {
    pub official_status: Option<String>,
    pub official_category: Option<BilingualText>,
    pub item: ItemLabel,
    pub suggestion: bool,
    pub condition: Option<String>,
    pub streams: Vec<String>,
    pub choose_condition: bool,
}
#[derive(uniffi::Record)]
pub struct CatalogCount {
    pub stream: String,
    pub count: u32,
}
#[derive(uniffi::Record)]
pub struct MunicipalCatalog {
    pub rows: Vec<CatalogRow>,
    pub counts: Vec<CatalogCount>,
    pub total: u32,
    pub tags: Vec<BrowseTag>,
    pub choices: Vec<String>,
    pub needs_guide: bool,
    pub clothing: bool,
    pub lookup_url: Option<String>,
}
#[derive(uniffi::Record)]
pub struct ItemSupport {
    pub phones: Vec<String>,
    pub district_available: bool,
    pub hotline: Option<String>,
    pub hotline_url: Option<String>,
    pub directory_url: String,
    pub edit_url: Option<String>,
    pub has_schedule: bool,
    pub wearable: bool,
}
#[derive(uniffi::Record)]
pub struct AreaExample {
    pub area: String,
    pub name: BilingualText,
    pub handoffs: Vec<Handoff>,
}
#[derive(uniffi::Record)]
pub struct MunicipalPhotoExamples {
    pub area: String,
    pub name: BilingualText,
    pub photos: Vec<ReferencePhoto>,
}

#[derive(uniffi::Record)]
pub struct Comparison {
    pub examples: Vec<AreaExample>,
    pub consensus: Option<String>,
    pub count: u32,
}
#[derive(uniffi::Record)]
pub struct RegionalReading {
    pub item: ItemLabel,
    pub readings: String,
}

impl Context {
    fn query<'a>(
        &'a self,
        item: &'a str,
        date: LocalDate,
        condition: Option<&'a str>,
    ) -> RuleQuery<'a> {
        RuleQuery {
            area: &self.area,
            date,
            item,
            district: self.district.as_deref().filter(|x| !x.is_empty()),
            village: self.village.as_deref().filter(|x| !x.is_empty()),
            condition,
        }
    }
}
fn local_rule(row: &ResolvedRule<'_>) -> bool {
    row.rule.catalog
        || row.catalog_evidence.is_some()
        || row.item_evidence.is_some()
        || !row
            .rule
            .guide_choice
            .as_deref()
            .is_some_and(|c| c == "local-confirmation" || c.starts_with("national-"))
}
fn clothing_query(text: &str) -> bool {
    let normalized = group_key(text).replace('-', "");
    let chinese = normalized
        .strip_prefix("附近的")
        .or_else(|| normalized.strip_prefix("附近"))
        .unwrap_or(&normalized);
    for noun in [
        "舊衣",
        "旧衣",
        "舊衣服",
        "旧衣服",
        "舊衣物",
        "旧衣物",
        "衣物",
    ] {
        if let Some(rest) = chinese.strip_prefix(noun) {
            let kind = rest
                .strip_prefix("回收")
                .or_else(|| rest.strip_prefix("捐贈"))
                .unwrap_or(rest);
            if ["", "箱", "桶", "筒"].contains(&kind) {
                return true;
            }
        }
    }
    let text = normalized
        .trim_start_matches("nearby")
        .trim_end_matches("nearme")
        .trim_end_matches("nearby");
    let text = text
        .strip_prefix("old")
        .or_else(|| text.strip_prefix("used"))
        .unwrap_or(text);
    ["clothes", "clothing"]
        .iter()
        .filter_map(|noun| text.strip_prefix(noun))
        .any(|tail| {
            let rest = ["donation", "collection", "recycling"]
                .iter()
                .find_map(|mode| tail.strip_prefix(mode))
                .unwrap_or(tail);
            [
                "", "bin", "bins", "bank", "banks", "box", "boxes", "dropoff", "dropoffs",
            ]
            .contains(&rest)
        })
}
pub(super) fn official_verdict<'a>(row: &'a ResolvedRule<'_>) -> &'a Rule {
    if row.catalog_relation == Some(trash_core::rules::CatalogRelation::Agreement) {
        if let Some(source) = catalog_source(row)
            .filter(|r| r.official_status.is_some() || r.official_category.is_some())
        {
            return source;
        }
    }
    row.rule.as_ref()
}

fn catalog_source<'a>(r: &'a ResolvedRule<'_>) -> Option<&'a Rule> {
    r.catalog_evidence
        .or_else(|| r.rule.catalog.then_some(r.rule.as_ref()))
}

#[uniffi::export]
impl Edition {
    pub fn municipal_catalog(
        &self,
        context: Context,
        query: String,
        stream: String,
        tag: String,
    ) -> Result<MunicipalCatalog, EditionError> {
        let date = context
            .date
            .parse()
            .map_err(|_| EditionError::InvalidContext)?;
        let area = self
            .sorting
            .areas
            .iter()
            .find(|a| a.id == context.area)
            .ok_or(EditionError::InvalidContext)?;
        let searching = !query.trim().is_empty();
        let items: Vec<_> = if searching {
            self.sorting
                .search(&query, 100)
                .into_iter()
                .map(|(i, s, _)| (i, s))
                .collect()
        } else {
            self.sorting
                .index
                .items()
                .iter()
                .map(|i| (i, false))
                .collect()
        };
        let mut counts = BTreeMap::<String, u32>::new();
        let mut tags = BTreeSet::new();
        let mut rows = Vec::new();
        let mut has_local = false;
        let mut total = 0;
        let search_term = group_key(&query);
        for (item, suggestion) in items {
            let records = self
                .sorting
                .catalog_rows(context.query(&item.id, date, None))
                .map_err(|_| EditionError::InvalidContext)?;
            let streams: BTreeSet<_> = records.iter().map(|r| r.rule.stream.clone()).collect();
            let item_tags: BTreeSet<_> = item
                .tags
                .iter()
                .chain(
                    records
                        .iter()
                        .filter(|r| r.rule.guide_choice.is_none())
                        .flat_map(|r| &r.rule.tags),
                )
                .cloned()
                .collect();
            let eligible = stream.is_empty() || stream == "all" || streams.contains(&stream);
            if eligible {
                tags.extend(item_tags.iter().cloned());
            }
            if !searching && !tag.is_empty() && !item_tags.contains(&tag) {
                continue;
            }
            total += 1;
            for s in &streams {
                *counts.entry(s.clone()).or_default() += 1;
            }
            if !searching && (!eligible || (stream.is_empty() && tag.is_empty())) {
                continue;
            }
            let mut exact = records.iter().filter(|r| {
                searching
                    && r.rule.condition.is_some()
                    && catalog_source(r).is_some_and(|c| {
                        c.source_name
                            .iter()
                            .chain(c.condition_names.iter().map(|n| &n.en))
                            .any(|name| group_key(name) == search_term)
                    })
            });
            let first = exact.next().and_then(|r| r.rule.condition.clone());
            let condition = if exact.next().is_some() { None } else { first };
            let choose_condition =
                condition.is_none() && records.iter().any(|r| r.rule.condition.is_some());
            has_local |= !suggestion && records.iter().any(local_rule);
            let display = records
                .iter()
                .filter(|row| {
                    condition
                        .as_ref()
                        .is_none_or(|id| row.rule.condition.as_ref() == Some(id))
                })
                .collect::<Vec<_>>();
            let verdict = match display.as_slice() {
                [row] => Some(official_verdict(row)),
                _ => None,
            };
            rows.push(CatalogRow {
                official_status: verdict.and_then(|r| r.official_status.clone()),
                official_category: verdict.and_then(|r| {
                    r.official_category.as_ref().map(|zh| BilingualText {
                        zh: zh.clone(),
                        en: r.official_category_en.as_ref().unwrap_or(zh).clone(),
                    })
                }),
                item: item.into(),
                suggestion,
                condition,
                streams: streams.into_iter().collect(),
                choose_condition,
            });
        }
        let mut choices = Vec::new();
        for c in self.sorting.guide_choices(&context.area) {
            if context
                .district
                .as_ref()
                .zip(c.district.as_ref())
                .is_some_and(|(a, b)| a != b)
                || (!stream.is_empty() && stream != "all" && c.stream.as_deref() != Some(&stream))
            {
                continue;
            }
            tags.extend(c.tags.iter().chain(&c.match_tags).cloned());
            if !tag.is_empty() && c.tags.iter().chain(&c.match_tags).any(|t| t == &tag) {
                choices.push(c.id.clone());
            }
        }
        let clothing = clothing_query(&query);
        Ok(MunicipalCatalog {
            rows,
            counts: counts
                .into_iter()
                .map(|(stream, count)| CatalogCount { stream, count })
                .collect(),
            total,
            choices,
            tags: tags
                .into_iter()
                .filter_map(|id| {
                    Some(BrowseTag {
                        label: self.sorting.tags.get(&id)?.into(),
                        id,
                    })
                })
                .collect(),
            needs_guide: searching && !clothing && !has_local,
            clothing,
            lookup_url: area.item_lookup_url.clone(),
        })
    }

    pub fn item_support(&self, area: String, district: String, item: String) -> ItemSupport {
        let g = &self.sorting.guide;
        let teams = g.cleaning_teams.get(&area);
        let city = self.sorting.areas.iter().find(|a| a.id == area);
        ItemSupport {
            phones: teams
                .and_then(|d| d.get(&district))
                .cloned()
                .unwrap_or_default(),
            district_available: teams.is_some(),
            hotline: g.sorting_help.get("phone").cloned(),
            hotline_url: g.sorting_help.get("source_url").cloned(),
            directory_url: "https://data.moenv.gov.tw/dataset/detail/WR_S_04".into(),
            edit_url: g
                .repository
                .as_ref()
                .filter(|_| g.authored_item_ids.contains(&item))
                .map(|repo| format!("https://github.com/{repo}/edit/HEAD/data/items/{item}.toml")),
            has_schedule: city.and_then(|a| a.schedule).unwrap_or(true),
            wearable: self
                .sorting
                .item(&area, &item)
                .is_some_and(|i| i.tags.iter().any(|t| t == "wearable-clothes")),
        }
    }

    pub fn photo_examples(
        &self,
        context: Context,
        item: String,
        include_local: bool,
    ) -> Result<Vec<MunicipalPhotoExamples>, EditionError> {
        let date = context
            .date
            .parse()
            .map_err(|_| EditionError::InvalidContext)?;
        let Some(areas) = self.photo_areas.get(&item) else {
            return Ok(vec![]);
        };
        let mut result = Vec::new();
        for a in self
            .sorting
            .areas
            .iter()
            .filter(|a| areas.contains(&a.id) && (include_local || a.id != context.area))
        {
            let photos: Vec<_> = self
                .sorting
                .catalog_photos(&a.id, &item, date)
                .map_err(|_| EditionError::InvalidContext)?
                .into_iter()
                .map(|(r, p)| ReferencePhoto::from_rule(r, p))
                .collect();
            if !photos.is_empty() {
                result.push(MunicipalPhotoExamples {
                    area: a.id.clone(),
                    name: BilingualText {
                        en: a.name_en.clone(),
                        zh: a.name_zh.clone(),
                    },
                    photos,
                });
            }
        }
        Ok(result)
    }

    pub fn compare_item(
        &self,
        context: Context,
        item: String,
        condition: Option<String>,
    ) -> Result<Comparison, EditionError> {
        let date = context
            .date
            .parse()
            .map_err(|_| EditionError::InvalidContext)?;
        let condition = condition
            .as_deref()
            .filter(|c| *c != "other-condition" && !c.starts_with("source-"));
        let mut examples = Vec::new();
        let mut outcomes = BTreeSet::new();
        let mut statuses = BTreeSet::new();
        let mut count = 0;
        let mut possible = true;
        for area in self.sorting.areas.iter().filter(|a| a.id != context.area) {
            let rows = self
                .sorting
                .catalog_rows(RuleQuery {
                    area: &area.id,
                    item: &item,
                    date,
                    condition,
                    district: None,
                    village: None,
                })
                .map_err(|_| EditionError::InvalidContext)?;
            let mut found = false;
            for row in rows.iter().filter(|r| local_rule(r)) {
                found = true;
                let r = &row.rule;
                possible &= r.stream != "check" && r.action_kind != "components";
                if let Some(status) = row
                    .catalog_evidence
                    .and_then(|e| e.official_status.as_ref())
                    .or(r.official_status.as_ref())
                {
                    statuses.insert(status.clone());
                }
                outcomes.insert((
                    r.stream.clone(),
                    r.action_kind.clone(),
                    r.pickup_stream.as_ref().unwrap_or(&r.stream).clone(),
                    r.restricts_pickup || row.catalog_evidence.is_some_and(|e| e.restricts_pickup),
                ));
            }
            count += u32::from(found);
            let handoffs: Vec<_> = rows
                .into_iter()
                .filter(|r| {
                    catalog_source(r).is_some()
                        || r.item_evidence.is_some()
                        || r.rule.guide_choice.is_none()
                        || (r.rule.listed
                            && !r
                                .rule
                                .guide_choice
                                .as_deref()
                                .unwrap_or("")
                                .starts_with("national-"))
                })
                .map(Handoff::from)
                .collect();
            if !handoffs.is_empty() {
                examples.push(AreaExample {
                    area: area.id.clone(),
                    name: BilingualText {
                        zh: area.name_zh.clone(),
                        en: area.name_en.clone(),
                    },
                    handoffs,
                });
            }
        }
        let consensus = if possible && count >= 2 && statuses.len() <= 1 && outcomes.len() == 1 {
            outcomes.into_iter().next().map(|r| r.0)
        } else {
            None
        };
        Ok(Comparison {
            examples,
            consensus,
            count,
        })
    }
    pub fn regional_readings(&self, language: String) -> Vec<RegionalReading> {
        self.sorting
            .index
            .items()
            .iter()
            .filter_map(|item| {
                let names = match language.as_str() {
                    "taiwanese" => &item.taiwanese,
                    "hakka" => &item.hakka,
                    _ => return None,
                };
                (!names.is_empty()).then(|| RegionalReading {
                    item: item.into(),
                    readings: names
                        .iter()
                        .map(|(k, v)| format!("{k} {}", v.join(" / ")))
                        .collect::<Vec<_>>()
                        .join(" · "),
                })
            })
            .collect()
    }
}
