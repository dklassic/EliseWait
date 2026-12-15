//! Resolution of publisher-scoped local disposal guidance on a Taiwan calendar date.
use crate::Localized;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, fmt, str::FromStr};

/// A civil date without a clock or time zone. The browser supplies the date in Taiwan.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(try_from = "DateValue", into = "String")]
pub struct LocalDate(NaiveDate);

#[derive(Deserialize)]
#[serde(untagged)]
enum DateValue {
    Text(String),
    Toml {
        #[serde(rename = "$__toml_private_datetime")]
        date: String,
    },
}

impl TryFrom<DateValue> for LocalDate {
    type Error = String;
    fn try_from(value: DateValue) -> Result<Self, Self::Error> {
        match value {
            DateValue::Text(date) | DateValue::Toml { date } => date.parse(),
        }
    }
}

impl FromStr for LocalDate {
    type Err = String;
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let invalid = || format!("expected a valid YYYY-MM-DD date, received {text}");
        if text.len() != 10
            || !text.bytes().enumerate().all(|(i, b)| match i {
                4 | 7 => b == b'-',
                _ => b.is_ascii_digit(),
            })
        {
            return Err(invalid());
        }
        NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .map(Self)
            .map_err(|_| invalid())
    }
}

impl LocalDate {
    pub fn naive(self) -> NaiveDate {
        self.0
    }
}

impl fmt::Display for LocalDate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}
impl From<LocalDate> for String {
    fn from(date: LocalDate) -> String {
        date.to_string()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuleFile {
    pub schema_version: u32,
    pub area: String,
    pub reviewed: LocalDate,
    /// Explicit publisher coverage for subdivisions. Individual rules can override it.
    #[serde(default)]
    pub covers_subareas: bool,
    pub rule: Vec<Rule>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rule {
    pub item: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// Present when the item is linked to a sourced sorting-guide choice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide_choice: Option<String>,
    #[serde(default)]
    pub listed: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub catalog: bool,
    /// True only for a reviewed non-truck or mixed handoff represented by "consult".
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub published_handoff: bool,
    /// The source requires a specialist or prior arrangement for all or a stated
    /// subset of this item. An ordinary municipal truck handoff alone would fail.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub restricts_pickup: bool,
    /// Material-only projection, used to compare named municipal records.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub comparison_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub district: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub village: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub covers_subareas: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_from: Option<LocalDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effective_to: Option<LocalDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition_names: Option<Localized<String>>,
    pub stream: String,
    /// Collection service when it differs from the material's disposal category.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pickup_stream: Option<String>,
    pub instructions: Localized<String>,
    pub action_kind: String,
    pub action_url: String,
    pub source_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_category_en: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_name: Option<String>,
    /// Publisher item and reviewed source edition supporting a narrower physical variant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_source_item: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_source_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_digest: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub source_language_note: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub photos: Vec<CatalogPhoto>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub source_links: Vec<SourceLink>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<HandoffStep>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub days: Vec<u8>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HandoffStep {
    pub label: Localized<String>,
    pub action_kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pickup_stream: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CatalogPhoto {
    pub url: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub inline: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub source_page: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SourceLink {
    pub label: String,
    pub url: String,
}

pub fn is_pickup_stream(value: &str) -> bool {
    matches!(value, "general" | "food" | "recycling")
}

fn valid_action(kind: &str) -> bool {
    matches!(kind, "pickup" | "booking" | "dropoff" | "consult")
}

#[derive(Clone, Copy, Debug)]
pub struct RuleQuery<'a> {
    pub area: &'a str,
    pub item: &'a str,
    pub date: LocalDate,
    pub district: Option<&'a str>,
    pub village: Option<&'a str>,
    pub condition: Option<&'a str>,
}

fn bilingual(text: &Localized<String>) -> bool {
    !text.en.trim().is_empty() && !text.zh.trim().is_empty()
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CatalogRelation {
    Agreement,
    Exception,
    LocalOnly,
    EvidenceOnly,
}

#[derive(Serialize)]
pub struct ResolvedRule<'a> {
    #[serde(flatten)]
    pub rule: Cow<'a, Rule>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_relation: Option<CatalogRelation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_evidence: Option<&'a Rule>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_evidence: Option<&'a Rule>,
}

impl<'a> ResolvedRule<'a> {
    fn plain(rule: &'a Rule) -> Self {
        Self {
            rule: Cow::Borrowed(rule),
            catalog_relation: None,
            catalog_evidence: None,
            item_evidence: None,
        }
    }
}

impl RuleFile {
    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version != 1 || self.area.trim().is_empty() || self.rule.is_empty() {
            return Err("expected a version 1 rule file with an area and at least one rule".into());
        }
        for rule in &self.rule {
            let invalid =
                |reason| format!("invalid {} rule for {}: {reason}", self.area, rule.item);
            if rule.item.trim().is_empty()
                || [&rule.district, &rule.village, &rule.condition]
                    .into_iter()
                    .flatten()
                    .any(|s| s.trim().is_empty())
                || rule.village.is_some() && rule.district.is_none()
            {
                return Err(invalid("invalid item, locality or condition identifier"));
            }
            if rule
                .effective_from
                .zip(rule.effective_to)
                .is_some_and(|(a, b)| a > b)
            {
                return Err(invalid("reversed effective dates"));
            }
            if rule.condition.is_some() != rule.condition_names.is_some()
                || rule.condition_names.as_ref().is_some_and(|s| !bilingual(s))
                || !bilingual(&rule.instructions)
            {
                return Err(invalid("missing bilingual instructions or condition label"));
            }
            if !matches!(
                rule.stream.as_str(),
                "general" | "food" | "recycling" | "bulky" | "check"
            ) || !(rule.action_kind == "components" || valid_action(&rule.action_kind))
                || !rule.action_url.starts_with("https://")
                || !rule.source_url.starts_with("https://")
            {
                return Err(invalid("invalid stream, handoff or source"));
            }
            if rule.restricts_pickup && (!rule.published_handoff || rule.action_kind != "consult") {
                return Err(invalid("pickup restriction requires a qualified handoff"));
            }
            if rule.scope_source_item.is_some() != rule.scope_digest.is_some()
                || rule.scope_source_kind.as_deref().is_some_and(|kind| {
                    rule.scope_source_item.is_none()
                        || !matches!(kind, "authored" | "guide" | "catalog")
                })
                || rule.scope_source_item.as_ref().is_some_and(|id| {
                    id.is_empty() || id == &rule.item || rule.source_name.is_none()
                })
                || rule.scope_digest.as_ref().is_some_and(|digest| {
                    digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit())
                })
            {
                return Err(invalid("invalid reviewed rule scope"));
            }
            if (rule.catalog && rule.action_kind == "pickup" && rule.pickup_stream.is_none())
                || rule
                    .pickup_stream
                    .as_deref()
                    .is_some_and(|s| rule.action_kind != "pickup" || !is_pickup_stream(s))
            {
                return Err(invalid("invalid pickup service"));
            }
            if rule.photos.iter().any(|p| {
                !p.url.starts_with("https://")
                    || (p.inline
                        && (p.source_page
                            || !(p.url.starts_with("https://recycle.tyoem.gov.tw/")
                                || p.url.starts_with("https://recycle.epb.taichung.gov.tw/"))))
                    || p.thumbnail.as_deref().is_some_and(|path| {
                        path.strip_prefix("./media/new-taipei/")
                            .and_then(|name| name.strip_suffix(".jpg"))
                            .is_none_or(|hash| {
                                hash.is_empty() || !hash.bytes().all(|c| c.is_ascii_hexdigit())
                            })
                    })
            }) || [
                &rule.official_status,
                &rule.official_category,
                &rule.official_category_en,
                &rule.source_name,
            ]
            .into_iter()
            .flatten()
            .any(|s| s.trim().is_empty())
            {
                return Err(invalid("invalid publisher metadata"));
            }
            if (rule.action_kind == "components") == rule.steps.is_empty()
                || rule.steps.iter().any(|step| {
                    !bilingual(&step.label)
                        || !valid_action(&step.action_kind)
                        || (step.action_kind == "pickup") != step.pickup_stream.is_some()
                        || step
                            .pickup_stream
                            .as_deref()
                            .is_some_and(|s| !is_pickup_stream(s))
                        || step
                            .action_url
                            .as_deref()
                            .is_some_and(|s| !s.starts_with("https://"))
                })
            {
                return Err(invalid("invalid component handoff"));
            }
            let mut links = std::collections::BTreeSet::new();
            if rule.source_links.iter().any(|link| {
                link.label.trim().is_empty()
                    || !link.url.starts_with("https://")
                    || !links.insert(link.url.as_str())
            }) {
                return Err(invalid("invalid or repeated source link"));
            }
            let mut days = [false; 7];
            for &day in &rule.days {
                if !(1..=7).contains(&day)
                    || std::mem::replace(&mut days[usize::from(day - 1)], true)
                {
                    return Err(invalid("weekdays must be unique ISO weekday numbers"));
                }
            }
        }
        Ok(())
    }

    /// Resolve the published records in scope, then compare each surviving catalog
    /// variant against the answer its own material, locality and date would receive.
    pub fn resolve_guidance(&self, query: RuleQuery<'_>) -> Result<Vec<ResolvedRule<'_>>, String> {
        Ok(self
            .resolve(query)?
            .into_iter()
            .map(|record| {
                if !record.is_named() {
                    return ResolvedRule::plain(record);
                }
                let scope = RuleQuery {
                    district: record.district.as_deref().or(query.district),
                    village: record.village.as_deref().or(query.village),
                    condition: record.condition.as_deref().or(query.condition),
                    ..query
                };
                // A link to the cleaning team supplies neither a verdict nor handling
                // instructions. Compare municipal evidence only with substantive rules.
                let is_guidance =
                    |r: &&Rule| r.guide_choice.as_deref() != Some("local-confirmation");
                let tag = self.material_rule(scope).filter(is_guidance);
                let local = record
                    .catalog
                    .then(|| self.baseline(scope, |r| !r.catalog && !r.comparison_only))
                    .flatten()
                    .filter(is_guidance);
                if let Some(prior) = local.filter(|r| r.is_named()) {
                    let against_prior = record.relation(Some(prior));
                    if matches!(
                        against_prior,
                        CatalogRelation::Agreement | CatalogRelation::EvidenceOnly
                    ) {
                        let inherited = prior.relation(tag);
                        let mut result = if matches!(
                            inherited,
                            CatalogRelation::Agreement | CatalogRelation::EvidenceOnly
                        ) {
                            record.with_evidence(tag.unwrap_or(prior), against_prior)
                        } else {
                            // A source adding no new handoff cannot erase an applicable
                            // local exception, such as a narrower set of collection days.
                            record.with_evidence(prior, inherited)
                        };
                        result.item_evidence = Some(prior);
                        return result;
                    }
                }
                let baseline = tag.or(local);
                let relation = record.relation(baseline);
                if let Some(base) = baseline.filter(|_| {
                    matches!(
                        relation,
                        CatalogRelation::Agreement | CatalogRelation::EvidenceOnly
                    )
                }) {
                    return record.with_evidence(base, relation);
                }
                ResolvedRule {
                    catalog_relation: Some(relation),
                    ..ResolvedRule::plain(record)
                }
            })
            .collect())
    }

    /// Applicable material-only answer for a specified source scope and date.
    pub fn material_rule(&self, query: RuleQuery<'_>) -> Option<&Rule> {
        self.baseline(query, |r| r.comparison_only)
    }

    fn baseline(&self, scope: RuleQuery<'_>, choose: impl Fn(&Rule) -> bool) -> Option<&Rule> {
        let matching: Vec<_> = self
            .rule
            .iter()
            .filter(|rule| {
                choose(rule)
                    && rule.applies(scope, self.covers_subareas)
                    && rule
                        .district
                        .as_deref()
                        .is_none_or(|s| Some(s) == scope.district)
                    && rule
                        .village
                        .as_deref()
                        .is_none_or(|s| Some(s) == scope.village)
                    && rule
                        .condition
                        .as_deref()
                        .is_none_or(|s| Some(s) == scope.condition)
            })
            .collect();
        let mut best = matching.iter().copied().filter(|candidate| {
            !matching
                .iter()
                .any(|r| r.supersedes(candidate, scope, self.covers_subareas))
        });
        let first = best.next();
        first.filter(|_| best.next().is_none())
    }

    /// Return all viable answers in publisher order. An unknown condition or subdivision
    /// can leave several candidates; the client can ask for the missing detail.
    pub fn resolve(&self, query: RuleQuery<'_>) -> Result<Vec<&Rule>, String> {
        if query.village.is_some() && query.district.is_none() {
            return Err("select a district before a village".into());
        }
        if self.area != query.area {
            return Ok(Vec::new());
        }
        let candidates: Vec<_> = self
            .rule
            .iter()
            .filter(|rule| !rule.comparison_only && rule.applies(query, self.covers_subareas))
            .collect();
        Ok(candidates
            .iter()
            .copied()
            .filter(|rule| {
                !candidates
                    .iter()
                    .any(|other| other.supersedes(rule, query, self.covers_subareas))
            })
            .collect())
    }
}

impl Rule {
    pub fn is_named(&self) -> bool {
        !self.comparison_only
            && (self.catalog
                || self.guide_choice.is_none()
                || self.listed
                    && !self
                        .guide_choice
                        .as_deref()
                        .unwrap_or("")
                        .starts_with("national-"))
    }

    fn relation(&self, baseline: Option<&Rule>) -> CatalogRelation {
        use CatalogRelation::{Agreement, EvidenceOnly, Exception, LocalOnly};

        let classified = self.stream != "check";
        let handoff = self.action_kind != "consult";
        let excludes_recycling = self.official_status.as_deref() == Some("不可回收");
        // A named guide choice can itself direct the resident to a contractor
        // or a cleaning team. With no material rule to supplement, its cited
        // source and instructions are the primary local answer.
        if baseline.is_none() && !self.catalog {
            return LocalOnly;
        }
        if !(classified || handoff || self.published_handoff || excludes_recycling) {
            return EvidenceOnly;
        }
        let Some(base) = baseline else {
            return LocalOnly;
        };
        let base_classified = base.stream != "check";
        let base_handoff = base.action_kind != "consult";
        let base_excludes_recycling = base.official_status.as_deref() == Some("不可回收");
        if classified && base_classified && self.stream != base.stream
            || excludes_recycling && base.stream == "recycling"
            || base_excludes_recycling && self.stream == "recycling"
        {
            return Exception;
        }
        if self.restricts_pickup && base.action_kind == "pickup"
            || base.restricts_pickup && self.action_kind == "pickup"
        {
            return Exception;
        }
        let pickup = |rule: &Rule| {
            rule.pickup_stream
                .as_ref()
                .unwrap_or(&rule.stream)
                .to_owned()
        };
        if handoff && base_handoff {
            if self.action_kind == "components" && base.action_kind == "pickup" {
                // Separating parts only changes a known truck assignment when a part
                // must use a different service.
                let truck = pickup(base);
                if self.steps.iter().any(|step| {
                    step.action_kind != "consult"
                        && (step.action_kind != "pickup"
                            || step.pickup_stream.as_deref() != Some(&truck))
                }) {
                    return Exception;
                }
            } else if self.action_kind != base.action_kind
                || self.action_kind == "pickup" && pickup(self) != pickup(base)
            {
                return Exception;
            }
        }
        let mut adds_steps = false;
        if self.action_kind == "components" && base.action_kind == "components" {
            for step in &self.steps {
                let same_part = base
                    .steps
                    .iter()
                    .find(|prior| prior.label.zh == step.label.zh);
                if same_part.is_some_and(|prior| {
                    step.action_kind != "consult"
                        && prior.action_kind != "consult"
                        && (step.action_kind != prior.action_kind
                            || step.action_kind == "pickup"
                                && step.pickup_stream != prior.pickup_stream)
                }) {
                    return Exception;
                }
                adds_steps |= same_part.is_none()
                    || same_part.is_some_and(|prior| {
                        step.action_kind != "consult" && prior.action_kind == "consult"
                    });
            }
        }
        if self.action_kind == "pickup"
            && base.action_kind == "pickup"
            && !self.days.is_empty()
            && base.days.iter().any(|day| !self.days.contains(day))
        {
            // Following a weekday offered by the guide would miss the local service.
            return Exception;
        }
        let adds_days =
            !self.days.is_empty() && self.days.iter().any(|day| !base.days.contains(day));
        let adds_link = !matches!(self.action_kind.as_str(), "pickup" | "components")
            && self.action_url != self.source_url
            && self.action_url != base.action_url;
        if classified && !base_classified
            || excludes_recycling && !base_classified && !base_excludes_recycling
            || handoff && !base_handoff
            || self.published_handoff && !base_handoff && !base.published_handoff
            || self.restricts_pickup && !base.restricts_pickup && !base_handoff
            || self.action_kind == "components" && base.action_kind != "components"
            || adds_steps
            || adds_days
            || adds_link && !base_handoff
        {
            // The municipality fills an open question or supplies a further option.
            // Wording and publication URLs do not establish incompatible handoffs.
            LocalOnly
        } else if !classified && !handoff && !excludes_recycling && base_handoff {
            EvidenceOnly
        } else {
            Agreement
        }
    }

    fn with_evidence<'a>(&'a self, base: &Rule, relation: CatalogRelation) -> ResolvedRule<'a> {
        let mut rule = base.clone();
        rule.comparison_only = false;
        rule.catalog = self.catalog;
        rule.source_name.clone_from(&self.source_name);
        rule.scope_source_item.clone_from(&self.scope_source_item);
        rule.scope_source_kind.clone_from(&self.scope_source_kind);
        rule.scope_digest.clone_from(&self.scope_digest);
        if self.condition.is_some() {
            rule.condition.clone_from(&self.condition);
            rule.condition_names.clone_from(&self.condition_names);
        }
        if self.district.is_some() {
            rule.district.clone_from(&self.district);
        }
        if self.village.is_some() {
            rule.village.clone_from(&self.village);
        }
        rule.effective_from = rule.effective_from.max(self.effective_from);
        if let Some(end) = self.effective_to {
            rule.effective_to = Some(rule.effective_to.map_or(end, |base_end| base_end.min(end)));
        }
        ResolvedRule {
            rule: Cow::Owned(rule),
            catalog_relation: Some(relation),
            catalog_evidence: Some(self),
            item_evidence: None,
        }
    }

    fn applies(&self, query: RuleQuery<'_>, parent_coverage: bool) -> bool {
        let matches =
            |scope: Option<&str>, asked: Option<&str>| scope.zip(asked).is_none_or(|(a, b)| a == b);
        let broader = query.district.is_some() && self.district.is_none()
            || query.village.is_some() && self.village.is_none();
        self.item == query.item
            && self.effective_from.is_none_or(|d| d <= query.date)
            && self.effective_to.is_none_or(|d| query.date <= d)
            && matches(self.district.as_deref(), query.district)
            && matches(self.village.as_deref(), query.village)
            && matches(self.condition.as_deref(), query.condition)
            && (!broader || self.covers_subareas.unwrap_or(parent_coverage))
    }

    fn supersedes(&self, broader: &Rule, query: RuleQuery<'_>, parent_coverage: bool) -> bool {
        if self.scope_source_item.is_some() != broader.scope_source_item.is_some()
            && self.is_named()
            && broader.is_named()
        {
            // Prefer the actual item's instruction wherever it covers the
            // projected alternative. Unknown subdivisions/conditions can still
            // leave separate alternatives when neither covers the other.
            let target = RuleQuery {
                district: query.district.or(broader.district.as_deref()),
                village: query.village.or(broader.village.as_deref()),
                condition: query.condition.or(broader.condition.as_deref()),
                ..query
            };
            return self.scope_source_item.is_none()
                && self.applies(target, parent_coverage)
                && self
                    .district
                    .as_deref()
                    .is_none_or(|d| Some(d) == target.district)
                && self
                    .village
                    .as_deref()
                    .is_none_or(|v| Some(v) == target.village)
                && self
                    .condition
                    .as_deref()
                    .is_none_or(|c| Some(c) == target.condition);
        }
        // A selected subdivision can specialize its ancestors. An unselected subdivision
        // remains a possible answer alongside its ancestors and siblings.
        let extends =
            |specific: &Option<String>, general: &Option<String>, selected: Option<&str>| {
                specific == general
                    || (general.is_none() && specific.is_some() && specific.as_deref() == selected)
            };
        if !extends(&self.district, &broader.district, query.district)
            || !extends(&self.village, &broader.village, query.village)
        {
            return false;
        }
        let narrower_scope = self.district != broader.district || self.village != broader.village;
        // An edition check on a generic guide does not supersede a reviewed
        // municipal item binding. Dated, named local exceptions still apply.
        if !narrower_scope
            && self.condition == broader.condition
            && self.scope_source_item.is_some() != broader.scope_source_item.is_some()
            && (self.scope_source_item.is_some() && !broader.is_named()
                || broader.scope_source_item.is_some() && !self.is_named())
        {
            return self.scope_source_item.is_some();
        }
        // A confirmation link supplies no disposal verdict and cannot replace
        // existing publisher instructions simply because its guide date changed.
        if broader.guide_choice.as_deref() == Some("local-confirmation")
            && self.catalog
            && self.condition == broader.condition
        {
            return true;
        }
        if self.guide_choice.as_deref() == Some("local-confirmation")
            && broader.catalog
            && self.condition == broader.condition
        {
            return false;
        }
        // A dated city catalog replaces the old citywide answer only in the
        // same scope. Other conditions stay available until the resident chooses.
        if !narrower_scope && self.catalog != broader.catalog {
            if self.condition == broader.condition {
                // A later municipal revision or temporary exception takes effect on its
                // own dates even when the catalog still carries its earlier general advice.
                let (catalog, prior) = if self.catalog {
                    (self, broader)
                } else {
                    (broader, self)
                };
                if prior.effective_from > catalog.effective_from
                    || prior
                        .effective_to
                        .is_some_and(|end| catalog.effective_to.is_none_or(|until| end < until))
                {
                    return !self.catalog;
                }
                return self.catalog;
            }
            return broader.condition.is_none()
                && self.condition.is_some()
                && self.condition.as_deref() == query.condition;
        }
        if !narrower_scope && self.guide_choice.is_none() != broader.guide_choice.is_none() {
            // A publisher's applicable item rule takes precedence at the same locality,
            // including when the resident still needs to choose an item condition.
            return self.guide_choice.is_none()
                && (self.condition.is_none()
                    || broader.condition.is_none()
                    || self.condition == broader.condition);
        }
        if self.condition == broader.condition {
            return narrower_scope;
        }
        if self.condition.is_none() {
            return narrower_scope;
        }
        broader.condition.is_none() && self.condition.as_deref() == query.condition
    }
}
