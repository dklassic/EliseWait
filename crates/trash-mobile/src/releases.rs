//! Validated, content-addressed native editions. Network transport belongs to the client.
use crate::{Edition, EditionError};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};

const MAX_PACK: u64 = 25 * 1024 * 1024;
const MAX_MANIFEST: usize = 128 * 1024;
const CAPABILITIES: &[&str] = &["sorting-v1", "regions-v1"];

#[derive(Deserialize)]
struct Schema {
    major: u32,
    minor: u32,
}

impl Schema {
    fn supported(&self) -> bool {
        self.major == 1 && self.minor == 0
    }
}

#[derive(Clone, Deserialize, uniffi::Record)]
pub struct Pack {
    pub url: String,
    pub bytes: u64,
    pub sha256: String,
    pub dependencies: Vec<String>,
    #[serde(default)]
    pub bounds: Vec<Vec<f64>>,
}

#[derive(Deserialize)]
struct Manifest {
    schema: Schema,
    id: String,
    source_revision: String,
    reader_capabilities: Vec<String>,
    packs: BTreeMap<String, Pack>,
}

#[derive(Clone, Deserialize, uniffi::Record)]
pub struct EditionReference {
    pub id: String,
    pub url: String,
}

#[derive(Deserialize)]
struct Pointer {
    schema: Schema,
    editions: Vec<EditionReference>,
}

#[derive(Deserialize)]
struct SortingPack {
    search: trash_core::SearchIndex,
    guide: trash_core::guidance::Guide,
    catalogs: Vec<trash_core::guidance::Catalog>,
}

#[derive(Deserialize)]
struct CompatibleCatalog {
    digest: String,
    cleaning_teams: BTreeMap<String, BTreeMap<String, Vec<String>>>,
    sorting_help: BTreeMap<String, String>,
    authored_item_ids: BTreeSet<String>,
    repository: Option<String>,
    pickup_services: BTreeMap<String, BTreeMap<String, Vec<trash_core::visits::PickupAction>>>,
    areas: BTreeMap<String, CompatibleArea>,
}

#[derive(Deserialize)]
struct CompatibleArea {
    schedule: Option<bool>,
    item_lookup_url: Option<String>,
}

fn apply_legacy_catalog(
    data: &[u8],
    revision: &str,
    metadata: &[u8],
    guide: &mut trash_core::guidance::Guide,
) {
    let Ok(extra) = serde_json::from_slice::<CompatibleCatalog>(metadata) else {
        return;
    };
    let Ok(body) = std::str::from_utf8(data) else {
        return;
    };
    let revision = serde_json::to_string(revision).expect("a string JSON-encodes");
    let marker = format!(r#""guide":{{"revision":{revision},"index_sha256":"#);
    let Some(start) = body.find(&marker) else {
        return;
    };
    let offset = start + r#""guide":{"revision":"#.len();
    let mut digest = Sha256::new();
    digest.update(&data[..offset]);
    digest.update(b"\"\"");
    digest.update(&data[offset + revision.len()..]);
    if format!("{:x}", digest.finalize()) != extra.digest {
        return;
    }
    guide.cleaning_teams = extra.cleaning_teams;
    guide.sorting_help = extra.sorting_help;
    guide.authored_item_ids = extra.authored_item_ids;
    guide.repository = extra.repository;
    guide.pickup_services = extra.pickup_services;
    for area in &mut guide.areas {
        if let Some(fields) = extra.areas.get(&area.id) {
            area.schedule = fields.schedule;
            area.item_lookup_url.clone_from(&fields.item_lookup_url);
        }
    }
}

#[derive(Clone, uniffi::Object)]
pub struct Release {
    raw: Arc<[u8]>,
    manifest: Arc<Manifest>,
    store: PathBuf,
}

fn digest_format(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

// The v1 publisher hashes the compact JSON body, then appends the id as
// its final field. Hash the published bytes to preserve property order and
// JSON number formatting across the JavaScript and Rust readers.
fn manifest_matches(data: &[u8], expected: &str) -> bool {
    let suffix = format!(",\"id\":\"{expected}\"}}");
    let Some(body) = data.strip_suffix(suffix.as_bytes()) else {
        return false;
    };
    let mut hash = Sha256::new();
    hash.update(body);
    hash.update(b"}");
    format!("{:x}", hash.finalize()) == expected
}

fn slug(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn atomic_write(directory: &Path, name: &str, bytes: &[u8]) -> Result<(), EditionError> {
    fs::create_dir_all(directory).map_err(|_| EditionError::StorageUnavailable)?;
    let mut staging =
        tempfile::NamedTempFile::new_in(directory).map_err(|_| EditionError::StorageUnavailable)?;
    staging
        .write_all(bytes)
        .and_then(|_| staging.as_file().sync_all())
        .map_err(|_| EditionError::StorageUnavailable)?;
    staging
        .persist(directory.join(name))
        .map_err(|_| EditionError::StorageUnavailable)?;
    Ok(())
}

#[uniffi::export]
pub fn edition_references(data: Vec<u8>) -> Result<Vec<EditionReference>, EditionError> {
    if data.len() > MAX_MANIFEST {
        return Err(EditionError::IncompatibleData);
    }
    let pointer: Pointer =
        serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
    if !pointer.schema.supported()
        || pointer.editions.len() > 5
        || pointer.editions.is_empty()
        || pointer.editions.iter().any(|entry| {
            !digest_format(&entry.id) || entry.url != format!("{}/manifest.json", entry.id)
        })
    {
        return Err(EditionError::IncompatibleData);
    }
    Ok(pointer.editions)
}

#[uniffi::export]
impl Release {
    #[uniffi::constructor]
    pub fn inspect(
        store: String,
        expected: String,
        data: Vec<u8>,
    ) -> Result<Arc<Self>, EditionError> {
        if data.len() > MAX_MANIFEST {
            return Err(EditionError::IncompatibleData);
        }
        let manifest: Manifest =
            serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
        if !manifest.schema.supported()
            || manifest.id != expected
            || !digest_format(&manifest.id)
            || !manifest_matches(&data, &expected)
            || manifest.source_revision.is_empty()
            || manifest.packs.len() > 128
            || manifest
                .reader_capabilities
                .iter()
                .any(|capability| !CAPABILITIES.contains(&capability.as_str()))
            || manifest
                .packs
                .get("sorting")
                .is_none_or(|pack| !pack.dependencies.is_empty())
            || manifest.packs.iter().any(|(id, pack)| {
                !slug(id)
                    || !digest_format(&pack.sha256)
                    || pack.url != format!("packs/{}.json", pack.sha256)
                    || pack.bytes == 0
                    || pack.bytes > MAX_PACK
            })
        {
            return Err(EditionError::IncompatibleData);
        }
        let release = Arc::new(Self {
            raw: data.into(),
            manifest: Arc::new(manifest),
            store: PathBuf::from(store),
        });
        for id in release.manifest.packs.keys() {
            release.dependencies(id, &mut BTreeSet::new(), &mut BTreeSet::new())?;
        }
        Ok(release)
    }

    #[uniffi::constructor]
    pub fn active(store: String) -> Result<Arc<Self>, EditionError> {
        Self::read_manifest(store, "active.json")
    }
}

impl Release {
    pub(crate) fn read_manifest(store: String, filename: &str) -> Result<Arc<Self>, EditionError> {
        let file = fs::File::open(Path::new(&store).join(filename))
            .map_err(|_| EditionError::MissingData)?;
        let mut bytes = Vec::new();
        file.take(MAX_MANIFEST as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| EditionError::StorageUnavailable)?;
        let manifest: Manifest =
            serde_json::from_slice(&bytes).map_err(|_| EditionError::IncompatibleData)?;
        Self::inspect(store, manifest.id, bytes)
    }

    pub(crate) fn packs(&self) -> impl Iterator<Item = (&String, &Pack)> {
        self.manifest.packs.iter()
    }

    pub(crate) fn store_path(&self) -> String {
        self.store.to_string_lossy().into_owned()
    }

    pub(crate) fn activation_lock(&self) -> Result<File, EditionError> {
        fs::create_dir_all(&self.store).map_err(|_| EditionError::StorageUnavailable)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.store.join("activation.lock"))
            .map_err(|_| EditionError::StorageUnavailable)?;
        fs2::FileExt::lock_exclusive(&lock).map_err(|_| EditionError::StorageUnavailable)?;
        Ok(lock)
    }

    pub(crate) fn remember_region(&self, area: &str) -> Result<(), EditionError> {
        atomic_write(&self.store, &format!("region-{area}.json"), &self.raw)
    }
}

#[uniffi::export]
impl Release {
    pub fn id(&self) -> String {
        self.manifest.id.clone()
    }

    pub fn source_revision(&self) -> String {
        self.manifest.source_revision.clone()
    }

    pub fn pack(&self, id: String) -> Option<Pack> {
        self.manifest.packs.get(&id).cloned()
    }

    pub fn has_pack(&self, id: String) -> bool {
        self.read(&id).is_ok()
    }

    pub fn install_pack(&self, id: String, data: Vec<u8>) -> Result<(), EditionError> {
        let pack = self
            .manifest
            .packs
            .get(&id)
            .ok_or(EditionError::MissingData)?;
        self.verify(pack, &data)?;
        for dependency in &pack.dependencies {
            self.read(dependency)?;
        }
        atomic_write(&self.store.join("packs"), &pack.sha256, &data)
    }

    pub fn sorting(&self) -> Result<Arc<Edition>, EditionError> {
        let data = self.read("sorting")?;
        let mut pack: SortingPack =
            serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
        if pack.guide.sorting_help.is_empty() {
            if let Ok(metadata) = fs::read(self.store.join("legacy-catalog.json")) {
                apply_legacy_catalog(
                    &data,
                    &self.manifest.source_revision,
                    &metadata,
                    &mut pack.guide,
                );
            }
        }
        Edition::from_parts(pack.search, pack.guide, pack.catalogs)
    }

    pub fn activate(&self) -> Result<Arc<Edition>, EditionError> {
        let edition = self.sorting()?;
        let _lock = self.activation_lock()?;
        atomic_write(&self.store, "active.json", &self.raw)?;
        Ok(edition)
    }

    /// Keep the known-good region available until the edition commit succeeds.
    pub fn activate_for_region(&self, area: String) -> Result<Arc<Edition>, EditionError> {
        let edition = self.sorting()?;
        self.open_region(area.clone())?;
        let _lock = self.activation_lock()?;
        if let Ok(active) = Self::active(self.store_path()) {
            if active.manifest.id != self.manifest.id && active.open_region(area.clone()).is_ok() {
                active.remember_region(&area)?;
            }
        }
        atomic_write(&self.store, "active.json", &self.raw)?;
        // The selected region is already available through the active manifest.
        // A failure to refresh its fallback after the commit must leave it usable.
        let _ = self.remember_region(&area);
        Ok(edition)
    }
}

impl Release {
    fn dependencies<'a>(
        &'a self,
        id: &'a str,
        path: &mut BTreeSet<&'a str>,
        seen: &mut BTreeSet<&'a str>,
    ) -> Result<(), EditionError> {
        if seen.contains(id) {
            return Ok(());
        }
        if !path.insert(id) {
            return Err(EditionError::IncompatibleData);
        }
        let pack = self
            .manifest
            .packs
            .get(id)
            .ok_or(EditionError::IncompatibleData)?;
        for child in &pack.dependencies {
            self.dependencies(child, path, seen)?;
        }
        path.remove(id);
        seen.insert(id);
        Ok(())
    }

    fn verify(&self, pack: &Pack, bytes: &[u8]) -> Result<(), EditionError> {
        if bytes.len() as u64 != pack.bytes || format!("{:x}", Sha256::digest(bytes)) != pack.sha256
        {
            return Err(EditionError::DamagedPack);
        }
        Ok(())
    }

    pub(crate) fn bundled_area_names(&self) -> BTreeMap<String, Vec<String>> {
        #[derive(Deserialize)]
        struct Names {
            #[serde(default)]
            area_names: BTreeMap<String, Vec<String>>,
        }
        fs::read(self.store.join("legacy-catalog.json"))
            .ok()
            .and_then(|data| serde_json::from_slice::<Names>(&data).ok())
            .map(|n| n.area_names)
            .unwrap_or_default()
    }

    pub(crate) fn read(&self, id: &str) -> Result<Vec<u8>, EditionError> {
        let pack = self
            .manifest
            .packs
            .get(id)
            .ok_or(EditionError::MissingData)?;
        let file = fs::File::open(self.store.join("packs").join(&pack.sha256))
            .map_err(|_| EditionError::MissingData)?;
        let mut bytes = Vec::new();
        file.take(pack.bytes + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| EditionError::StorageUnavailable)?;
        self.verify(pack, &bytes)?;
        Ok(bytes)
    }
}

#[cfg(test)]
mod legacy_catalog_tests {
    use super::*;

    fn guide() -> trash_core::guidance::Guide {
        serde_json::from_value(serde_json::json!({
            "areas":[{"id":"hsinchu-county","name_en":"Hsinchu County","name_zh":"新竹縣","tracker_url":"https://example.org"}],
            "national_choices":[], "national_verdicts_from":"2026-01-01","sorting_guides":{},
            "guide_dates":{}, "guide_bindings":{}, "rules":{}
        })).unwrap()
    }

    #[test]
    fn legacy_catalog_requires_matching_contents_and_tolerates_build_labels() {
        let serialized = |revision: &str, item: &str| {
            format!(
                r#"{{"search":{{}},"guide":{{"revision":"{revision}","index_sha256":"x"}},"catalogs":["{item}"]}}"#
            )
        };
        let expected = format!("{:x}", Sha256::digest(serialized("", "water-bottle")));
        let metadata = serde_json::to_vec(&serde_json::json!({
            "digest":expected, "cleaning_teams":{}, "sorting_help":{"phone":"0800-085-717"},
            "authored_item_ids":[], "repository":"dklassic/EliseWait", "pickup_services":{},
            "areas":{"hsinchu-county":{"schedule":true,"item_lookup_url":"https://example.org/lookup"}}
        })).unwrap();
        let mut a = guide();
        apply_legacy_catalog(
            serialized("published", "water-bottle").as_bytes(),
            "published",
            &metadata,
            &mut a,
        );
        assert_eq!(
            a.sorting_help.get("phone").map(String::as_str),
            Some("0800-085-717")
        );
        assert_eq!(
            a.areas[0].item_lookup_url.as_deref(),
            Some("https://example.org/lookup")
        );
        let mut b = guide();
        apply_legacy_catalog(
            serialized("published", "different-item").as_bytes(),
            "published",
            &metadata,
            &mut b,
        );
        assert!(b.sorting_help.is_empty());
        assert!(b.areas[0].item_lookup_url.is_none());
    }
}
