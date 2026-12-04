//! Resolution of publisher-scoped local disposal guidance on a Taiwan calendar date.
use crate::Localized;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::{fmt, str::FromStr};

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

#[derive(Clone, Debug, Serialize, Deserialize)]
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
            .filter(|rule| rule.applies(query, self.covers_subareas))
            .collect();
        Ok(candidates
            .iter()
            .copied()
            .filter(|rule| !candidates.iter().any(|other| other.supersedes(rule, query)))
            .collect())
    }
}

impl Rule {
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

    fn supersedes(&self, broader: &Rule, query: RuleQuery<'_>) -> bool {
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
