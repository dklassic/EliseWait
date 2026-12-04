use anyhow::{bail, ensure, Context, Result};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::Path,
};
use url::Url;

#[derive(Deserialize)]
pub struct Registry {
    pub schema_version: u8,
    pub access: BTreeMap<String, Access>,
    pub reuse: BTreeMap<String, Reuse>,
    pub source: Vec<Source>,
}
#[derive(Deserialize)]
pub struct Access {
    pub automated: String,
    pub evidence: String,
    pub scope: String,
    pub hosts: Vec<String>,
    pub reviewed: toml::value::Datetime,
}
#[derive(Deserialize)]
pub struct Reuse {
    pub license: String,
    pub terms: String,
    pub attribution: String,
}
#[derive(Deserialize)]
pub struct Source {
    pub id: String,
    pub area: String,
    pub publisher: String,
    pub title: String,
    pub catalog: String,
    pub access: String,
    pub reuse: String,
    pub weekly: String,
    #[serde(default)]
    pub adapter: String,
    #[serde(default)]
    pub resources: BTreeMap<String, String>,
    pub browser_live: Option<Browser>,
}
#[derive(Deserialize)]
pub struct Browser {
    pub resource: String,
    pub status: String,
    pub min_interval_seconds: Option<u64>,
    pub verified_origin: Option<String>,
    pub fallback_url: String,
    pub checked: toml::value::Datetime,
    pub evidence: String,
}

pub fn https(text: &str) -> Result<Url> {
    let url = Url::parse(text)?;
    ensure!(
        url.scheme() == "https"
            && url.host_str().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && url.port().is_none(),
        "expected an uncredentialed HTTPS URL: {text}"
    );
    Ok(url)
}

pub fn allowed_resource(resource: &str, policy: &Access) -> Result<()> {
    let url = https(resource)?;
    ensure!(
        policy
            .hosts
            .iter()
            .any(|host| Some(host.as_str()) == url.host_str()),
        "resource host is outside reviewed policy: {url}"
    );
    Ok(())
}

pub fn slug(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

impl Registry {
    pub fn load(path: &Path) -> Result<Self> {
        let registry: Self = toml::from_str(&fs::read_to_string(path)?)?;
        registry.validate()?;
        Ok(registry)
    }

    pub fn eligible(&self, source: &Source) -> bool {
        matches!(
            source.weekly.as_str(),
            "snapshot" | "health_check" | "release_check"
        ) && self.access[&source.access].automated == "permitted"
    }

    pub fn publishes_snapshot(&self, source: &Source) -> bool {
        match source.weekly.as_str() {
            "manual" => matches!(
                self.access[&source.access].automated.as_str(),
                "unverified" | "permitted"
            ),
            "manual_snapshot" => self.access[&source.access].automated != "withdrawn",
            "snapshot" => self.eligible(source),
            _ => false,
        }
    }

    fn validate(&self) -> Result<()> {
        ensure!(self.schema_version == 1, "unsupported registry schema");
        for policy in self.access.values() {
            ensure!(
                matches!(
                    policy.automated.as_str(),
                    "permitted" | "unverified" | "denied" | "withdrawn"
                ),
                "unknown access status"
            );
            https(&policy.evidence)?;
            ensure!(
                !policy.scope.trim().is_empty() && policy.reviewed.date.is_some(),
                "access scope and review date required"
            );
        }
        for terms in self.reuse.values() {
            https(&terms.terms)?;
            ensure!(
                !terms.license.trim().is_empty() && !terms.attribution.trim().is_empty(),
                "missing reuse terms"
            );
        }
        let mut ids = BTreeSet::new();
        for s in &self.source {
            ensure!(
                slug(&s.id) && ids.insert(s.id.as_str()),
                "invalid or duplicate source {}",
                s.id
            );
            let access = self
                .access
                .get(&s.access)
                .context("unknown access policy")?;
            ensure!(
                self.reuse.contains_key(&s.reuse),
                "unknown reuse policy for {}",
                s.id
            );
            ensure!(
                !s.publisher.is_empty() && !s.title.is_empty() && !s.area.is_empty(),
                "source metadata required"
            );
            https(&s.catalog)?;
            ensure!(
                matches!(
                    s.weekly.as_str(),
                    "snapshot"
                        | "health_check"
                        | "release_check"
                        | "reference"
                        | "manual"
                        | "manual_snapshot"
                        | "disabled"
                ),
                "unknown weekly mode"
            );
            for resource in s.resources.values() {
                allowed_resource(resource, access)?;
            }
            if s.weekly == "reference" {
                ensure!(
                    match s.adapter.as_str() {
                        "cns_readings" =>
                            access.automated == "permitted"
                                && s.resources.len() == 2
                                && s.resources.contains_key("unicode")
                                && s.resources.contains_key("zhuyin"),
                        "new_taipei_recycling_items" =>
                            s.resources.len() == 1 && s.resources.contains_key("lookup"),
                        _ => false,
                    },
                    "invalid weekly reference source {}",
                    s.id
                );
            }
            if s.weekly == "manual" {
                ensure!(
                    s.adapter == "reviewed_clothing_bins" && s.resources.is_empty() && s.browser_live.is_none(),
                    "manual inventory must use reviewed clothing-bin records without remote fetches"
                );
            }
            ensure!(
                (s.weekly == "manual_snapshot") == (s.adapter == "ministry_reviewed_schedule"),
                "manual route snapshots require the reviewed Ministry adapter on {}",
                s.id
            );
            if s.weekly == "manual_snapshot" {
                ensure!(
                    !s.resources.is_empty()
                        && s.resources
                            .keys()
                            .all(|id| !id.is_empty()
                                && id.bytes().all(|c| c.is_ascii_alphanumeric()))
                        && s.resources.values().collect::<BTreeSet<_>>().len() == s.resources.len(),
                    "expected one distinct reviewed route page per route code on {}",
                    s.id
                );
            }
            if self.eligible(s) && s.adapter == "kaohsiung_district_schedules" {
                ensure!(
                    s.weekly == "snapshot" && !s.resources.is_empty(),
                    "missing district schedule feeds"
                );
                for key in s.resources.keys() {
                    crate::kaohsiung_stops::resource(key)?;
                }
            } else if self.eligible(s) {
                let keys: &[&str] = match (s.weekly.as_str(), s.adapter.as_str()) {
                    ("snapshot", adapter)
                        if crate::adapters::SCHEDULE_ADAPTERS.contains(&adapter) =>
                    {
                        &["stops"]
                    }
                    ("snapshot", "taipei_bins") => &["city", "venue"],
                    ("snapshot", "taipei_clothing_bins") => &["bins"],
                    ("snapshot", "tainan_clothing_bins") => &["permits"],
                    ("snapshot", "taipei_facilities") => &["facilities"],
                    ("snapshot", "taipei_recycling") => &["categories"],
                    ("release_check", "nlsc_boundary_catalog") => &["metadata"],
                    (
                        "health_check",
                        "new_taipei_positions"
                        | "taichung_positions"
                        | "tainan_positions"
                        | "kaohsiung_positions"
                        | "chiayi_city_positions",
                    ) => &["observations"],
                    ("health_check", "kaohsiung_estimates") => &["estimates"],
                    _ => bail!("unsupported weekly adapter on {}", s.id),
                };
                ensure!(
                    s.resources.len() == keys.len()
                        && keys.iter().all(|k| s.resources.contains_key(*k)),
                    "missing or unexpected resources on {}",
                    s.id
                );
            }
            if let Some(b) = &s.browser_live {
                ensure!(
                    matches!(
                        b.status.as_str(),
                        "verified" | "test_origin_only" | "blocked_origin"
                    ) && !b.evidence.trim().is_empty()
                        && b.checked.date.is_some(),
                    "invalid browser access evidence"
                );
                ensure!(
                    s.resources.contains_key(&b.resource),
                    "missing browser resource"
                );
                https(&b.fallback_url)?;
                if b.status == "verified" {
                    let origin = https(
                        b.verified_origin
                            .as_deref()
                            .context("missing verified origin")?,
                    )?;
                    ensure!(
                        origin.path() == "/"
                            && origin.query().is_none()
                            && b.min_interval_seconds.unwrap_or(0) > 0
                            && access.automated == "permitted",
                        "invalid verified browser rule"
                    );
                }
            }
        }
        Ok(())
    }
}
