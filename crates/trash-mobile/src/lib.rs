//! Native bindings for the same offline search index and municipal guidance as the web app.
use std::{collections::BTreeMap, sync::Arc};
use trash_core::{
    guidance::{Catalog, Guide, Sorting, Verdict},
    rules::{ResolvedRule, RuleQuery},
    Item, Localized, SearchIndex,
};

mod catalog;
pub use catalog::*;
mod junction;
pub use junction::*;
mod ministry;
pub use ministry::*;
mod places;
pub use places::*;
mod releases;
pub use releases::*;

uniffi::setup_scaffolding!();

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum EditionError {
    #[error("Offline sorting data is missing.")]
    MissingData,
    #[error("Offline sorting data is incompatible or damaged.")]
    IncompatibleData,
    #[error("The municipality or local date is invalid.")]
    InvalidContext,
    #[error("This item is no longer in the edition.")]
    UnknownItem,
    #[error("The downloaded data did not match the edition manifest.")]
    DamagedPack,
    #[error("The edition could not be saved to device storage.")]
    StorageUnavailable,
}

#[derive(Clone, uniffi::Record)]
pub struct BilingualText {
    pub en: String,
    pub zh: String,
}

impl From<&Localized<String>> for BilingualText {
    fn from(value: &Localized<String>) -> Self {
        Self {
            en: value.en.clone(),
            zh: value.zh.clone(),
        }
    }
}

#[derive(uniffi::Record)]
pub struct Municipality {
    pub id: String,
    pub name: BilingualText,
    pub guidance_url: String,
    pub tracker_url: String,
}

#[derive(uniffi::Record)]
pub struct ItemLabel {
    pub id: String,
    pub name: BilingualText,
}

impl From<&Item> for ItemLabel {
    fn from(item: &Item) -> Self {
        Self {
            id: item.id.clone(),
            name: (&item.names).into(),
        }
    }
}

#[derive(uniffi::Record)]
pub struct Hit {
    pub item: ItemLabel,
    pub suggestion: bool,
    pub matched_term: String,
}

#[derive(uniffi::Record)]
pub struct Context {
    pub area: String,
    pub date: String,
    pub district: Option<String>,
    pub village: Option<String>,
}

#[derive(uniffi::Record)]
pub struct Handoff {
    pub evidence: Vec<CatalogEvidence>,
    pub cited_name: Option<String>,
    pub basis: Option<String>,
    pub service: Option<String>,
    pub allowed_days: Vec<u8>,
    pub tags: Vec<String>,
    pub stream: String,
    pub pickup_stream: Option<String>,
    pub action: String,
    pub action_url: String,
    pub condition: Option<String>,
    pub condition_name: Option<BilingualText>,
    pub official_status: Option<String>,
    pub official_category: Option<BilingualText>,
    pub instructions: BilingualText,
    pub district: Option<String>,
    pub village: Option<String>,
    pub evidence_urls: Vec<String>,
    pub photos: Vec<ReferencePhoto>,
}

#[derive(uniffi::Record)]
pub struct ReferencePhoto {
    pub source_page: bool,
    pub publisher_name: Option<String>,
    pub source_url: String,
    pub photo_url: String,
    pub inline_url: Option<String>,
}

impl ReferencePhoto {
    fn from_rule(
        evidence: &trash_core::rules::Rule,
        photo: &trash_core::rules::CatalogPhoto,
    ) -> Self {
        Self {
            source_page: photo.source_page,
            publisher_name: evidence.source_name.clone(),
            source_url: evidence.source_url.clone(),
            photo_url: photo.url.clone(),
            inline_url: photo
                .thumbnail
                .as_ref()
                .and_then(|path| path.strip_prefix("./media/"))
                .map(|path| format!("https://{}/media/{path}", trash_core::destination::HOST))
                .or_else(|| photo.inline.then(|| photo.url.clone())),
        }
    }
}

impl From<ResolvedRule<'_>> for Handoff {
    fn from(resolved: ResolvedRule<'_>) -> Self {
        let evidence = extra_evidence(&resolved);
        let source = resolved.catalog_evidence.unwrap_or(&resolved.rule);
        let cited_name = source.source_name.clone();
        let published = official_verdict(&resolved);
        let official_status = published.official_status.clone();
        let official_category = published
            .official_category
            .as_ref()
            .map(|zh| BilingualText {
                en: published
                    .official_category_en
                    .as_ref()
                    .unwrap_or(zh)
                    .clone(),
                zh: zh.clone(),
            });
        let basis = resolved.rule.guide_choice.clone();
        let rule = resolved.rule;
        let mut photos = Vec::<ReferencePhoto>::new();
        let mut evidence_urls = vec![rule.source_url.clone()];
        for evidence in [
            Some(rule.as_ref()),
            resolved.item_evidence,
            resolved.catalog_evidence,
        ]
        .into_iter()
        .flatten()
        {
            for photo in &evidence.photos {
                if photos
                    .iter()
                    .any(|existing| existing.photo_url == photo.url)
                {
                    continue;
                }
                photos.push(ReferencePhoto::from_rule(evidence, photo));
            }
            for url in std::iter::once(&evidence.source_url)
                .chain(evidence.source_links.iter().map(|link| &link.url))
            {
                if !evidence_urls.contains(url) {
                    evidence_urls.push(url.clone());
                }
            }
        }
        Self {
            stream: rule.stream.clone(),
            pickup_stream: rule.pickup_stream.clone(),
            action: rule.action_kind.clone(),
            action_url: rule.action_url.clone(),
            condition: rule.condition.clone(),
            condition_name: rule.condition_names.as_ref().map(BilingualText::from),
            official_status,
            service: trash_core::guidance::pickup_service(&rule).map(str::to_owned),
            allowed_days: rule.days.clone(),
            tags: rule.tags.clone(),
            cited_name,
            basis,
            evidence,
            official_category: official_category.or_else(|| {
                rule.official_category.as_ref().map(|zh| BilingualText {
                    en: rule.official_category_en.as_ref().unwrap_or(zh).clone(),
                    zh: zh.clone(),
                })
            }),
            instructions: (&rule.instructions).into(),
            district: rule.district.clone(),
            village: rule.village.clone(),
            evidence_urls,
            photos,
        }
    }
}

#[derive(uniffi::Record)]
pub struct ItemGuidance {
    pub item: ItemLabel,
    pub handoffs: Vec<Handoff>,
    pub selected_condition: Option<String>,
    pub matched_tags: Vec<String>,
    pub related_items: Vec<ItemLabel>,
    pub pickup: PickupPlan,
}

#[derive(uniffi::Record)]
pub struct PickupPlan {
    pub kind: String,
    pub subdivision: Option<String>,
    pub days: Vec<u8>,
    pub next_date: Option<String>,
    pub source_url: Option<String>,
    pub notice: Option<BilingualText>,
    pub route_based: bool,
    pub partial: bool,
    pub steps: Vec<PickupStep>,
}

#[derive(uniffi::Record)]
pub struct PickupStep {
    pub service: Option<String>,
    pub label: BilingualText,
    pub kind: String,
    pub action_url: Option<String>,
    pub days: Vec<u8>,
    pub next_date: Option<String>,
}

#[derive(uniffi::Record)]
pub struct BrowseTag {
    pub id: String,
    pub label: BilingualText,
}

#[derive(uniffi::Record)]
pub struct GuideChoice {
    pub action: Option<String>,
    pub action_district: Option<String>,
    pub service: Option<String>,
    pub wearable: bool,
    pub tags: Vec<String>,
    pub id: String,
    pub parent: Option<String>,
    pub label: BilingualText,
    pub stream: Option<String>,
    pub guidance: Option<BilingualText>,
    pub source_url: String,
}

#[derive(uniffi::Object)]
pub struct Edition {
    sorting: Sorting,
    photo_areas: BTreeMap<String, std::collections::BTreeSet<String>>,
}

impl Edition {
    fn from_parts(
        index: SearchIndex,
        guide: Guide,
        catalogs: Vec<Catalog>,
    ) -> Result<Arc<Self>, EditionError> {
        let mut photo_areas: BTreeMap<String, std::collections::BTreeSet<String>> = BTreeMap::new();
        let mut area_catalogs = BTreeMap::new();
        for catalog in catalogs {
            for row in catalog.evidence.iter().filter(|r| !r.photos.is_empty()) {
                photo_areas
                    .entry(row.item.clone())
                    .or_default()
                    .insert(catalog.area.clone());
            }
            if area_catalogs
                .insert(catalog.area.clone(), catalog)
                .is_some()
            {
                return Err(EditionError::IncompatibleData);
            }
        }
        let sorting = Sorting::new(index, guide, area_catalogs)
            .map_err(|_| EditionError::IncompatibleData)?;
        Ok(Arc::new(Self {
            sorting,
            photo_areas,
        }))
    }
}

#[uniffi::export]
impl Edition {
    #[uniffi::constructor]
    pub fn open(
        search: Vec<u8>,
        guide: Vec<u8>,
        catalogs: Vec<Vec<u8>>,
    ) -> Result<Arc<Self>, EditionError> {
        if search.is_empty() || guide.is_empty() {
            return Err(EditionError::MissingData);
        }
        let index = serde_json::from_slice(&search).map_err(|_| EditionError::IncompatibleData)?;
        let guide =
            serde_json::from_slice::<Guide>(&guide).map_err(|_| EditionError::IncompatibleData)?;
        let catalogs = catalogs
            .into_iter()
            .map(|data| {
                serde_json::from_slice::<Catalog>(&data).map_err(|_| EditionError::IncompatibleData)
            })
            .collect::<Result<Vec<_>, _>>()?;
        Self::from_parts(index, guide, catalogs)
    }

    pub fn municipalities(&self) -> Vec<Municipality> {
        self.sorting
            .areas
            .iter()
            .map(|area| Municipality {
                id: area.id.clone(),
                name: BilingualText {
                    en: area.name_en.clone(),
                    zh: area.name_zh.clone(),
                },
                guidance_url: area.guidance_url().to_owned(),
                tracker_url: area.tracker_url.clone(),
            })
            .collect()
    }

    pub fn search(&self, query: String, limit: u32) -> Vec<Hit> {
        self.sorting
            .search(&query, limit.min(100) as usize)
            .into_iter()
            .map(|(item, suggestion, matched_term)| Hit {
                item: item.into(),
                suggestion,
                matched_term,
            })
            .collect()
    }

    pub fn guide_choices(&self, area: String) -> Vec<GuideChoice> {
        self.sorting
            .guide_choices(&area)
            .iter()
            .filter_map(|choice| {
                Some(GuideChoice {
                    action: choice.action.clone(),
                    action_district: choice.action_district.clone(),
                    service: choice.pickup_stream.clone(),
                    wearable: choice.condition.as_deref() == Some("wearable")
                        && choice.match_tags.iter().any(|t| t == "wearable-clothes"),
                    tags: choice
                        .match_tags
                        .iter()
                        .chain(&choice.tags)
                        .cloned()
                        .collect(),
                    id: choice.id.clone(),
                    parent: choice.parent.clone(),
                    label: choice.label.as_ref()?.into(),
                    stream: choice.stream.clone(),
                    guidance: choice.guidance.as_ref().map(BilingualText::from),
                    source_url: choice.source_url.clone(),
                })
            })
            .collect()
    }

    pub fn tags(&self) -> Vec<BrowseTag> {
        self.sorting
            .tags
            .iter()
            .map(|(id, label)| BrowseTag {
                id: id.clone(),
                label: label.into(),
            })
            .collect()
    }

    pub fn browse(&self, tag: String) -> Vec<Hit> {
        self.sorting
            .index
            .items()
            .iter()
            .filter(|item| item.tags.contains(&tag))
            .map(|item| Hit {
                item: item.into(),
                suggestion: false,
                matched_term: String::new(),
            })
            .collect()
    }

    pub fn guidance(
        &self,
        item: String,
        context: Context,
        condition: Option<String>,
    ) -> Result<ItemGuidance, EditionError> {
        let Verdict {
            item,
            candidates,
            selected_condition,
            matched_tags,
            variants,
            plan,
        } = self
            .sorting
            .verdict(RuleQuery {
                area: &context.area,
                item: &item,
                date: context
                    .date
                    .parse()
                    .map_err(|_| EditionError::InvalidContext)?,
                district: context
                    .district
                    .as_deref()
                    .filter(|value| !value.is_empty()),
                village: context.village.as_deref().filter(|value| !value.is_empty()),
                condition: condition.as_deref().filter(|value| !value.is_empty()),
            })
            .map_err(|_| EditionError::InvalidContext)?
            .ok_or(EditionError::UnknownItem)?;
        let related = self
            .sorting
            .group_members(&item.id)
            .iter()
            .filter_map(|id| self.sorting.item(&context.area, id))
            .chain(variants);
        Ok(ItemGuidance {
            item: item.into(),
            handoffs: candidates.into_iter().map(Handoff::from).collect(),
            selected_condition,
            matched_tags,
            related_items: related.map(ItemLabel::from).collect(),
            pickup: PickupPlan {
                kind: plan.kind,
                subdivision: plan.subdivision,
                days: plan.days,
                next_date: plan.next.map(|date| date.to_string()),
                source_url: plan.source,
                notice: plan.notice.as_ref().map(BilingualText::from),
                route_based: plan.route_based,
                partial: plan.partial,
                steps: plan
                    .steps
                    .into_iter()
                    .map(|step| PickupStep {
                        service: step.service,
                        label: (&step.label).into(),
                        kind: step.kind,
                        action_url: step.action_url,
                        days: step.days,
                        next_date: step.next.map(|date| date.to_string()),
                    })
                    .collect(),
            },
        })
    }
}
