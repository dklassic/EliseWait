mod discovery;
use crate::{BilingualText, Context, Edition, EditionError, ItemLabel, Release};
pub use discovery::*;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::Arc,
};
use trash_core::{
    boundaries::{Boundaries, Point},
    calendar::{calendar_end, day_plan, offset_date, DayPlan},
    rules::LocalDate,
    visits::{eligible, nearby_visits, Nearby, Place, Region, Snapshot, UpcomingIndex},
};

#[derive(Clone, uniffi::Record)]
pub struct Coordinates {
    pub lat: f64,
    pub lon: f64,
}

fn text(zh: &str, en: &str) -> BilingualText {
    BilingualText {
        zh: zh.into(),
        en: en.into(),
    }
}

impl From<Coordinates> for Point {
    fn from(value: Coordinates) -> Self {
        Self {
            lat: value.lat,
            lon: value.lon,
        }
    }
}

impl From<Point> for Coordinates {
    fn from(value: Point) -> Self {
        Self {
            lat: value.lat,
            lon: value.lon,
        }
    }
}

#[derive(uniffi::Record)]
pub struct Locality {
    pub area: String,
    pub district: String,
}

#[derive(uniffi::Record)]
pub struct AgendaDay {
    pub date: String,
    pub status: String,
    pub streams: Vec<String>,
    pub group_names: Vec<BilingualText>,
    pub recycling_groups: Vec<AgendaRecyclingGroup>,
    pub events: Vec<AgendaEvent>,
    pub route_based: bool,
    pub primary_source: Option<String>,
    pub evidence_urls: Vec<String>,
    pub note: Option<BilingualText>,
    pub scope: Option<BilingualText>,
}

#[derive(uniffi::Record)]
pub struct AgendaRecyclingGroup {
    pub name: BilingualText,
    pub examples: Option<BilingualText>,
}

#[derive(uniffi::Record)]
pub struct AgendaEvent {
    pub district: Option<BilingualText>,
    pub note: BilingualText,
    pub source_url: Option<String>,
}

fn localized_field(
    fields: &BTreeMap<String, serde_json::Value>,
    key: &str,
) -> Option<BilingualText> {
    let value: trash_core::Localized<String> =
        serde_json::from_value(fields.get(key)?.clone()).ok()?;
    Some(BilingualText::from(&value))
}

fn agenda_day(date: String, plan: DayPlan) -> AgendaDay {
    let recycling_groups: Vec<_> = plan
        .groups
        .iter()
        .filter_map(|group| {
            Some(AgendaRecyclingGroup {
                name: localized_field(&group.details, "name")
                    .or_else(|| localized_field(&group.details, "label"))?,
                examples: localized_field(&group.details, "examples"),
            })
        })
        .collect();
    let events = plan
        .events
        .iter()
        .filter_map(|event| {
            let string = |key: &str| event.details.get(key).and_then(serde_json::Value::as_str);
            Some(AgendaEvent {
                district: string("district")
                    .map(|zh| text(zh, string("district_en").unwrap_or(zh))),
                note: localized_field(&event.details, "note")?,
                source_url: string("source_url").map(str::to_owned),
            })
        })
        .collect();
    let mut evidence_urls = Vec::new();
    for url in plan.source.iter().chain(&plan.sources).chain(
        plan.groups
            .iter()
            .filter_map(|group| group.source_url.as_ref()),
    ) {
        if !evidence_urls.contains(url) {
            evidence_urls.push(url.clone());
        }
    }
    AgendaDay {
        date,
        status: plan.status,
        streams: plan.streams,
        group_names: recycling_groups
            .iter()
            .map(|group| group.name.clone())
            .collect(),
        recycling_groups,
        events,
        route_based: plan.route_based,
        primary_source: plan.source,
        evidence_urls,
        note: plan.note.as_ref().map(BilingualText::from),
        scope: plan.scope.as_ref().map(BilingualText::from),
    }
}

#[cfg(test)]
mod agenda_tests {
    use super::*;
    use serde_json::json;
    use trash_core::calendar::Calendar;

    #[test]
    fn carries_recycling_examples_scoped_sources_and_distinct_district_notices() {
        let calendar: Calendar = serde_json::from_value(json!({
            "weekdays": [4], "streams": ["recycling"], "source_url": "schedule",
            "sources": ["schedule", "rules"],
            "recycling_group": [{"days": [4], "name": {"en": "Paper", "zh-Hant-TW": "紙類"},
                "examples": {"en": "Plain paper", "zh-Hant-TW": "普通紙張"}, "source_url": "paper"}],
            "district": [{"name": "南竿鄉", "name_en": "Nangan Township", "event": [
                {"dates": ["2026-12-10"], "note": {"en": "13:00 Fuxing", "zh-Hant-TW": "13:00 復興站"}, "source_url": "notice"},
                {"dates": ["2026-12-10"], "note": {"en": "14:30 Ren’ai", "zh-Hant-TW": "14:30 仁愛站"}, "source_url": "notice"}
            ]}]
        })).unwrap();
        let date = "2026-12-10".parse::<LocalDate>().unwrap().naive();
        let day = agenda_day(date.to_string(), day_plan(Some(&calendar), None, "", date));
        assert_eq!(day.recycling_groups[0].name.en, "Paper");
        assert_eq!(
            day.recycling_groups[0].examples.as_ref().unwrap().zh,
            "普通紙張"
        );
        assert_eq!(day.primary_source.as_deref(), Some("schedule"));
        assert_eq!(day.evidence_urls, ["schedule", "rules", "paper"]);
        assert_eq!(day.events.len(), 2);
        assert_eq!(
            day.events[0].district.as_ref().unwrap().en,
            "Nangan Township"
        );
        assert_eq!(day.events[0].source_url.as_deref(), Some("notice"));
        assert_eq!(day.events[1].note.en, "14:30 Ren’ai");
        assert!(day_plan(Some(&calendar), None, "北竿鄉", date)
            .events
            .is_empty());
    }

    #[test]
    fn resolves_only_requested_sources_and_preserves_date_basis() {
        let data = json!({"source_records": {
            "a": {"title": "Record", "areas": ["national"], "date_basis": "catalog",
                "publisher_published": "2020-01-08", "app_checked": "2026-12-07", "app_updated": "2026-12-05"},
            "b": {"title": "Different record", "publisher_updated": "2026-12-07"}
        }}).to_string().into_bytes();
        let sources =
            published_source_details(data, vec!["missing".into(), "a".into(), "a".into()]).unwrap();
        assert_eq!(sources.len(), 1);
        let source = &sources[0];
        assert_eq!(source.url, "a");
        assert_eq!(source.checked.as_deref(), Some("2026-12-07"));
        assert_eq!(source.adopted.as_deref(), Some("2026-12-05"));
        assert_eq!(source.date_basis.as_deref(), Some("catalog"));
        assert!(
            source.publisher_updated.is_none(),
            "First publication and last revision are distinct dates"
        );
    }
}

#[uniffi::export]
impl Edition {
    pub fn agenda(&self, context: Context) -> Result<Vec<AgendaDay>, EditionError> {
        let mut date = context
            .date
            .parse::<LocalDate>()
            .map_err(|_| EditionError::InvalidContext)?
            .naive();
        let calendar = self.sorting.calendars.get(&context.area);
        let routes = self.sorting.daily_routes.get(&context.area);
        let end = calendar_end(date);
        let mut result = Vec::new();
        while date < end {
            result.push(agenda_day(
                date.to_string(),
                day_plan(
                    calendar,
                    routes,
                    context.district.as_deref().unwrap_or_default(),
                    date,
                ),
            ));
            let Some(tomorrow) = offset_date(date, 1) else {
                break;
            };
            date = tomorrow;
        }
        Ok(result)
    }

    pub fn districts(&self, area: String) -> Vec<District> {
        let mut names = self
            .sorting
            .district_names
            .get(&area)
            .cloned()
            .unwrap_or_default();
        if let Some(routes) = self.sorting.daily_routes.get(&area) {
            for name in routes.districts.keys() {
                names.insert(
                    name.clone(),
                    routes.district_names.get(name).unwrap_or(name).clone(),
                );
            }
        }
        if let Some(calendar) = self.sorting.calendars.get(&area) {
            for entry in &calendar.district {
                if let Some(name) = &entry.name {
                    names.insert(name.clone(), entry.name_en.as_ref().unwrap_or(name).clone());
                }
            }
        }
        names
            .into_iter()
            .map(|(id, en)| District {
                name: BilingualText { zh: id.clone(), en },
                id,
            })
            .collect()
    }
}

#[derive(uniffi::Record)]
pub struct District {
    pub id: String,
    pub name: BilingualText,
}

#[uniffi::export]
impl Release {
    pub fn locality(
        &self,
        point: Coordinates,
        accuracy: f64,
        manual: bool,
    ) -> Result<Option<Locality>, EditionError> {
        let data: Boundaries = serde_json::from_slice(&self.read("boundaries")?)
            .map_err(|_| EditionError::IncompatibleData)?;
        Ok(data
            .resolve(point.into(), accuracy, manual)
            .map(|local| Locality {
                area: local.area,
                district: local.district,
            }))
    }

    pub fn region(&self, area: String) -> Result<Arc<RegionalDirectory>, EditionError> {
        let current = self.open_region(area.clone());
        if current.is_ok() {
            return current;
        }
        if area.is_empty()
            || area.len() > 40
            || !area.bytes().all(|c| c.is_ascii_lowercase() || c == b'-')
        {
            return Err(EditionError::InvalidContext);
        }
        Self::read_manifest(self.store_path(), &format!("region-{area}.json"))
            .and_then(|release| release.open_region(area))
            .or(current)
    }

    pub fn open_region(&self, area: String) -> Result<Arc<RegionalDirectory>, EditionError> {
        let pack = self.read(&format!("region-{area}"))?;
        let mut data: Region =
            serde_json::from_slice(&pack).map_err(|_| EditionError::IncompatibleData)?;
        if data.id != area {
            return Err(EditionError::IncompatibleData);
        }
        if data.pickup_actions.is_empty() {
            #[derive(serde::Deserialize)]
            struct CompatiblePickups {
                digest: String,
                actions: BTreeMap<String, Vec<trash_core::visits::PickupAction>>,
            }
            let path = std::path::Path::new(&self.store_path())
                .join("pickup-compat")
                .join(format!("{area}.json"));
            if let Some(extra) = std::fs::read(path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<CompatiblePickups>(&bytes).ok())
            {
                if self
                    .pack(format!("region-{area}"))
                    .is_some_and(|p| p.sha256 == extra.digest)
                {
                    data.pickup_actions = extra.actions;
                }
            }
        }
        Ok(Arc::new(RegionalDirectory::new(
            data,
            Arc::new(self.clone()),
        )))
    }

    pub fn keep_region(&self, area: String) -> Result<(), EditionError> {
        self.open_region(area.clone())?;
        let _lock = self.activation_lock()?;
        self.remember_region(&area)
    }

    pub fn saved_stop_names(&self, saved: Vec<SavedStop>) -> HashMap<String, String> {
        let mut groups = BTreeMap::<String, Vec<String>>::new();
        for stop in saved {
            groups.entry(stop.area).or_default().push(stop.id);
        }
        let mut names = HashMap::new();
        for (area, ids) in groups {
            let Ok(region) = self.region(area.clone()) else {
                continue;
            };
            for id in ids {
                if let Some(place) = region.place("schedule".into(), id.clone()) {
                    if !place.address.is_empty() {
                        names.insert(format!("{area}:{id}"), place.address);
                    }
                }
            }
        }
        names
    }

    pub fn nearby_region_ids(
        &self,
        area: String,
        home: Option<Coordinates>,
        saved: Vec<SavedStop>,
    ) -> Vec<String> {
        self.region_ids_for(&area, home.as_ref(), &saved)
    }

    pub fn nearby_regions(
        &self,
        area: String,
        home: Option<Coordinates>,
        saved: Vec<SavedStop>,
    ) -> Vec<Arc<RegionalDirectory>> {
        self.regions_for(&area, home.as_ref(), &saved)
    }

    pub fn home_preview(
        &self,
        mut request: NearbyRequest,
        home_municipality: Option<String>,
    ) -> Result<NearbyResult, EditionError> {
        if home_municipality.as_deref() != Some(request.context.area.as_str()) {
            request.home = None;
        }
        let regions =
            self.regions_for(&request.context.area, request.home.as_ref(), &request.saved);
        nearby(regions, request)
    }
}

impl Release {
    fn regions_for(
        &self,
        area: &str,
        home: Option<&Coordinates>,
        saved: &[SavedStop],
    ) -> Vec<Arc<RegionalDirectory>> {
        self.region_ids_for(area, home, saved)
            .into_iter()
            .filter_map(|id| self.region(id).ok())
            .collect()
    }

    fn region_ids_for(
        &self,
        area: &str,
        home: Option<&Coordinates>,
        saved: &[SavedStop],
    ) -> Vec<String> {
        let mut regions = Vec::new();
        for (pack_id, pack) in self.packs() {
            let Some(id) = pack_id.strip_prefix("region-") else {
                continue;
            };
            let needed = id == area
                || saved.iter().any(|stop| stop.area == id)
                || home.is_some_and(|point| {
                    let margin_lat = 400.0 / 110000.0;
                    let margin_lon = margin_lat / point.lat.to_radians().cos().max(0.01);
                    pack.bounds.iter().any(|bounds| match bounds.as_slice() {
                        [south, west, north, east] => {
                            point.lat >= south - margin_lat
                                && point.lat <= north + margin_lat
                                && point.lon >= west - margin_lon
                                && point.lon <= east + margin_lon
                        }
                        _ => false,
                    })
                });
            if needed {
                regions.push(id.to_owned());
            }
        }
        regions
    }
}

#[uniffi::export]
impl Release {
    pub fn sources(
        &self,
        area: String,
        query: String,
    ) -> Result<Vec<PublishedSource>, EditionError> {
        let mut reference: Reference = serde_json::from_slice(&self.read("reference")?)
            .map_err(|_| EditionError::IncompatibleData)?;
        if reference.area_names.is_empty() && !query.trim().is_empty() {
            reference.area_names = self.bundled_area_names();
        }
        Ok(source_results(reference, area, query))
    }

    pub fn source_details(&self, urls: Vec<String>) -> Result<Vec<PublishedSource>, EditionError> {
        published_source_details(self.read("reference")?, urls)
    }
}

#[derive(serde::Deserialize)]
struct Reference {
    #[serde(default)]
    area_names: BTreeMap<String, Vec<String>>,
    source_records: BTreeMap<String, SourceFields>,
}

/// Look up exact citations in the bundled or downloaded edition. A calendar
/// can cite national records and records catalogued under a neighbouring area.
#[uniffi::export]
pub fn published_source_details(
    data: Vec<u8>,
    urls: Vec<String>,
) -> Result<Vec<PublishedSource>, EditionError> {
    let mut reference: Reference =
        serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
    Ok(urls
        .into_iter()
        .filter_map(|url| {
            reference
                .source_records
                .remove(&url)
                .map(|record| record.published(url))
        })
        .collect())
}

#[derive(serde::Deserialize, uniffi::Record)]
pub struct ImportedDataset {
    pub area: Option<String>,
    pub snapshot: String,
    pub snapshot_imported: Option<String>,
    pub release_year: Option<u32>,
    pub count: Option<u32>,
    pub license: Option<String>,
    pub license_url: Option<String>,
}

#[uniffi::export]
pub fn directory_sources(
    data: Vec<u8>,
    area: String,
    query: String,
) -> Result<Vec<PublishedSource>, EditionError> {
    let reference: Reference =
        serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
    Ok(source_results(reference, area, query))
}

fn source_results(reference: Reference, area: String, query: String) -> Vec<PublishedSource> {
    let term = query.trim().to_lowercase().replace('-', " ");
    let mut found: Vec<_> = reference
        .source_records
        .into_iter()
        .filter(|(url, r)| {
            let within = area.is_empty() || r.areas.iter().any(|a| a == &area || a == "national");
            let terms = r.topics.iter().map(|s| match s.as_str() {
                "rules" => "sorting rules 分類標準",
                "calendars" => "collection schedules 收運時程",
                "bulky" => "bulky waste 大型廢棄物",
                "dataset" => "datasets 資料集",
                "directory" => "local services 地方服務",
                _ => s.as_str(),
            });
            within
                && std::iter::once(url.as_str())
                    .chain([r.title.as_str(), r.publisher.as_deref().unwrap_or_default()])
                    .chain(r.areas.iter().map(String::as_str))
                    .chain(
                        r.areas
                            .iter()
                            .filter_map(|a| reference.area_names.get(a))
                            .flatten()
                            .map(String::as_str),
                    )
                    .chain(
                        r.areas
                            .iter()
                            .filter(|a| a.as_str() == "national")
                            .map(|_| "全國 National"),
                    )
                    .chain(terms)
                    .any(|s| s.to_lowercase().replace('-', " ").contains(&term))
        })
        .map(|(url, r)| r.published(url))
        .collect();
    found.sort_by(|a, b| {
        b.topics
            .iter()
            .any(|t| t == "rules")
            .cmp(&a.topics.iter().any(|t| t == "rules"))
            .then_with(|| a.title.cmp(&b.title))
    });
    found
}

#[derive(serde::Deserialize)]
struct SourceFields {
    #[serde(default)]
    topics: Vec<String>,
    publisher_publication_month: Option<String>,
    publisher_date_checked: Option<String>,
    #[serde(default)]
    snapshots: Vec<ImportedDataset>,
    snapshot: Option<String>,
    snapshot_imported: Option<String>,
    release_year: Option<u32>,
    count: Option<u32>,
    title: String,
    publisher: Option<String>,
    license: Option<String>,
    license_url: Option<String>,
    #[serde(default)]
    areas: Vec<String>,
    publisher_updated: Option<String>,
    date_basis: Option<String>,
    publisher_published: Option<String>,
    app_checked: Option<String>,
    app_updated: Option<String>,
}

impl SourceFields {
    fn published(mut self, url: String) -> PublishedSource {
        if let Some(snapshot) = self.snapshot {
            self.snapshots.push(ImportedDataset {
                area: None,
                snapshot,
                snapshot_imported: self.snapshot_imported,
                release_year: self.release_year,
                count: self.count,
                license: self.license.clone(),
                license_url: self.license_url.clone(),
            });
        }
        PublishedSource {
            snapshots: self.snapshots,
            topics: self.topics,
            published: self
                .publisher_published
                .clone()
                .or(self.publisher_publication_month),
            publisher_date_checked: self.publisher_date_checked,
            url,
            title: self.title,
            publisher: self.publisher,
            license: self.license,
            license_url: self.license_url,
            revised: self.publisher_updated.clone().or(self.publisher_published),
            publisher_updated: self.publisher_updated,
            date_basis: self.date_basis,
            checked: self.app_checked,
            adopted: self.app_updated,
        }
    }
}

#[derive(uniffi::Record)]
pub struct PublishedSource {
    pub published: Option<String>,
    pub publisher_date_checked: Option<String>,
    pub topics: Vec<String>,
    pub snapshots: Vec<ImportedDataset>,
    pub url: String,
    pub title: String,
    pub publisher: Option<String>,
    pub license: Option<String>,
    pub license_url: Option<String>,
    pub revised: Option<String>,
    pub publisher_updated: Option<String>,
    pub date_basis: Option<String>,
    pub checked: Option<String>,
    pub adopted: Option<String>,
}

#[derive(uniffi::Object)]
pub struct RegionalDirectory {
    data: Region,
    release: Arc<Release>,
    by_id: BTreeMap<(String, String), usize>,
    mapped: BTreeMap<String, Vec<usize>>,
}

#[derive(Clone, uniffi::Record)]
pub struct PlaceEntry {
    pub id: String,
    pub area: String,
    pub kind: String,
    pub address: String,
    pub district: Option<String>,
    pub village: Option<String>,
    pub route: Option<String>,
    pub route_id: Option<String>,
    pub sequence: Option<u32>,
    pub time: Option<String>,
    pub end_time: Option<String>,
    pub point: Option<Coordinates>,
    pub operator: Option<String>,
    pub permit: Option<String>,
    pub phone: Option<String>,
    pub note: Option<String>,
    pub publisher: String,
    pub source_url: String,
    pub retrieved_at: Option<String>,
    pub license_url: Option<String>,
    pub inventory: Option<BinInventory>,
}

#[derive(uniffi::Record)]
pub struct PlaceDirections {
    pub destination: String,
    pub label: BilingualText,
    pub point_note: Option<BilingualText>,
    pub point_source_url: Option<String>,
    pub point_source_label: Option<BilingualText>,
}

#[derive(Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum BinInventory {
    CityManaged,
    VenueManaged,
}

fn bin_inventory(row: &Place) -> Option<BinInventory> {
    match row.kind.as_deref() {
        Some("city_bin") => Some(BinInventory::CityManaged),
        Some("venue_bin") => Some(BinInventory::VenueManaged),
        _ => None,
    }
}

#[derive(uniffi::Record)]
pub struct Bounds {
    pub south: f64,
    pub west: f64,
    pub north: f64,
    pub east: f64,
}

#[derive(uniffi::Record)]
pub struct PlaceFilter {
    pub kind: String,
    pub district: String,
    pub query: String,
    pub date: Option<String>,
    pub stream: String,
    pub route: String,
    pub bounds: Option<Bounds>,
    pub limit: u32,
    pub inventory: Option<BinInventory>,
}

#[derive(uniffi::Record)]
pub struct PlacePage {
    pub rows: Vec<PlaceEntry>,
    pub next_offset: Option<u32>,
}

#[derive(uniffi::Record)]
pub struct PlaceDirectoryFallback {
    pub message: BilingualText,
    pub url: String,
    pub label: BilingualText,
}

#[uniffi::export]
impl Edition {
    pub fn place_directory_fallback(
        &self,
        area: String,
        kind: String,
    ) -> Option<PlaceDirectoryFallback> {
        let area = self.sorting.areas.iter().find(|entry| entry.id == area)?;
        let local_waste_service = || text("當地清運服務", "Local waste service");
        let (message, url, label) = match kind.as_str() {
            "clothing_bins" => {
                let (url, label) = if let Some(url) = area.clothing_bins_url.as_deref() {
                    (
                        url,
                        text(
                            "地方政府舊衣回收資訊",
                            "Local clothing recycling information",
                        ),
                    )
                } else {
                    // Older sorting packs omit the national recycling map metadata.
                    let url = self
                        .sorting
                        .clothing_recycling_map()
                        .unwrap_or("https://recycle.moenv.gov.tw/utmap/stations?class=8");
                    (
                        url,
                        text(
                            "環境部資源回收地圖",
                            "Ministry of Environment recycling map",
                        ),
                    )
                };
                (text("尚未收錄此地區的舊衣回收箱。可透過官方資訊查詢收受地點。",
                      "The clothing-bin directory is unavailable here. Check the official recycling service for local options."),
                 url, label)
            }
            "bins" => (
                text("當地垃圾桶清冊待確認。", "Local bin inventory unverified."),
                area.tracker_url.as_str(),
                local_waste_service(),
            ),
            "facilities" => (
                text(
                    "尚未收錄此地區的定點收運資料。",
                    "The timed drop-off directory is unavailable here.",
                ),
                area.tracker_url.as_str(),
                local_waste_service(),
            ),
            "schedule" => (
                text("當地站點班表待確認。", "Local stop timetable unverified."),
                area.tracker_url.as_str(),
                text("官方垃圾車查詢", "Official tracker"),
            ),
            _ => return None,
        };
        Some(PlaceDirectoryFallback {
            message,
            url: url.into(),
            label,
        })
    }
}

#[derive(uniffi::Record)]
pub struct BookingChannel {
    pub kind: String,
    pub label: Option<BilingualText>,
    pub url: Option<String>,
    pub phone: Option<String>,
    pub detail: Option<BilingualText>,
}

#[derive(uniffi::Record)]
pub struct BulkyGuide {
    pub national_reviewed: Option<String>,
    pub district_online: bool,
    pub reviewed: String,
    pub types: Vec<ItemLabel>,
    pub selected_type: Option<String>,
    pub separate_service: bool,
    pub hide_district: bool,
    pub eligibility: Option<BilingualText>,
    pub prepare: Option<BilingualText>,
    pub pickup: Option<BilingualText>,
    pub channels: Vec<BookingChannel>,
    pub source_urls: Vec<String>,
    pub instructions: Vec<BulkyInstruction>,
}

#[derive(uniffi::Record)]
pub struct BulkyInstruction {
    pub label: BilingualText,
    pub detail: BilingualText,
    pub source_url: String,
    pub action_url: Option<String>,
    pub action_label: Option<BilingualText>,
}

fn entry(area: &str, kind: &str, row: &Place, snapshot: &Snapshot) -> PlaceEntry {
    PlaceEntry {
        id: row.id.clone(),
        area: area.into(),
        kind: kind.into(),
        address: row.addr.clone().unwrap_or_default(),
        district: row.district.clone(),
        village: row.village.clone(),
        route: row.route.clone(),
        route_id: row.route_id.clone(),
        sequence: row.sequence,
        time: row.time.clone(),
        end_time: row.end_time.clone(),
        point: row.point().map(Into::into),
        operator: row.operator.clone(),
        permit: row.permit.clone(),
        phone: row.phone.clone(),
        note: row
            .note
            .as_ref()
            .and_then(|value| value.as_str().map(str::to_owned)),
        publisher: snapshot.publisher.clone(),
        license_url: snapshot.license_url.clone(),
        source_url: row
            .timetable_source_url
            .as_ref()
            .or(row.source_url.as_ref())
            .unwrap_or(&snapshot.catalog)
            .clone(),
        retrieved_at: snapshot.retrieved_at.clone(),
        inventory: bin_inventory(row),
    }
}

impl RegionalDirectory {
    fn new(data: Region, release: Arc<Release>) -> Self {
        let mut by_id = BTreeMap::new();
        let mut mapped = BTreeMap::new();
        for (kind, snapshot) in &data.snapshots {
            let mut ordered = Vec::new();
            for (index, row) in snapshot.records.iter().enumerate() {
                by_id.insert((kind.clone(), row.id.clone()), index);
                if row.point().is_some() {
                    ordered.push(index);
                }
            }
            ordered.sort_by(|&a, &b| {
                snapshot.records[a]
                    .lat
                    .unwrap_or_default()
                    .total_cmp(&snapshot.records[b].lat.unwrap_or_default())
            });
            mapped.insert(kind.clone(), ordered);
        }
        Self {
            data,
            release,
            by_id,
            mapped,
        }
    }
}

#[derive(uniffi::Record)]
pub struct ReminderCall {
    pub id: String,
    pub time: String,
    pub address: String,
    pub route: String,
    pub streams: Vec<String>,
}

#[derive(uniffi::Record)]
pub struct ReminderDay {
    pub date: String,
    pub uncertain: bool,
    pub calls: Vec<ReminderCall>,
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn source_revision(&self) -> String {
        self.release.source_revision()
    }

    pub fn area(&self) -> String {
        self.data.id.clone()
    }

    pub fn edition_id(&self) -> String {
        self.release.id()
    }

    pub fn edition_release(&self) -> Arc<Release> {
        Arc::clone(&self.release)
    }

    pub fn schedule_retrieved_at(&self) -> Option<String> {
        self.data.snapshots.get("schedule")?.retrieved_at.clone()
    }

    pub fn has_place_directory(&self, kind: String) -> bool {
        self.data.snapshots.contains_key(&kind)
    }

    pub fn reminder_week(
        &self,
        kind: String,
        id: String,
        date: String,
    ) -> Result<Vec<ReminderDay>, EditionError> {
        let start = date
            .parse::<LocalDate>()
            .map_err(|_| EditionError::InvalidContext)?
            .naive();
        let directory = match kind.as_str() {
            "stop" => "schedule",
            "facility" => "facilities",
            _ => return Err(EditionError::InvalidContext),
        };
        let snapshot = self
            .data
            .snapshots
            .get(directory)
            .ok_or(EditionError::MissingData)?;
        let index = self
            .by_id
            .get(&(directory.to_owned(), id))
            .ok_or(EditionError::MissingData)?;
        let place = &snapshot.records[*index];
        (0..7)
            .map(|offset| {
                let date = offset_date(start, offset).ok_or(EditionError::InvalidContext)?;
                let result = trash_core::visits::site_visits(&self.data, directory, place, date);
                let calls = result
                    .visits
                    .into_iter()
                    .filter(|call| call.start < 1440)
                    .map(|call| ReminderCall {
                        id: call.place.id.clone(),
                        time: format!("{:02}:{:02}", call.start / 60, call.start % 60),
                        address: call
                            .place
                            .addr
                            .clone()
                            .or_else(|| call.place.operator.clone())
                            .unwrap_or_else(|| call.place.id.clone()),
                        route: [call.place.route.as_deref(), call.place.run.as_deref()]
                            .into_iter()
                            .flatten()
                            .collect::<Vec<_>>()
                            .join(" · "),
                        streams: call.streams,
                    })
                    .collect();
                Ok(ReminderDay {
                    date: date.to_string(),
                    uncertain: result.uncertain,
                    calls,
                })
            })
            .collect()
    }

    pub fn facility_reminder_times(
        &self,
        id: String,
        date: String,
    ) -> Result<Option<Vec<String>>, EditionError> {
        let date = date
            .parse::<LocalDate>()
            .map_err(|_| EditionError::InvalidContext)?
            .naive();
        Ok(self.data.facility_opening_minutes(&id, date).map(|starts| {
            starts
                .into_iter()
                .map(|start| format!("{:02}:{:02}", start / 60, start % 60))
                .collect()
        }))
    }

    pub fn place(&self, kind: String, id: String) -> Option<PlaceEntry> {
        let (key, index) = self.by_id.get_key_value(&(kind, id))?;
        let snap = self.data.snapshots.get(&key.0)?;
        Some(entry(
            &self.data.id,
            &key.0,
            snap.records.get(*index)?,
            snap,
        ))
    }

    pub fn place_directions(
        &self,
        kind: String,
        id: String,
        city: String,
    ) -> Option<PlaceDirections> {
        let (key, index) = self.by_id.get_key_value(&(kind, id))?;
        let row = self.data.snapshots.get(&key.0)?.records.get(*index)?;
        let point = row.point();
        if key.0 == "clothing_bins" && point.is_none() {
            return None;
        }
        let address = row.addr.as_deref().filter(|value| !value.trim().is_empty());
        let destination = if row.house_reference.is_some() {
            format!(
                "{}{}{}",
                city,
                row.district.as_deref().unwrap_or_default(),
                address?
            )
        } else if let Some(point) = point {
            format!("{},{}", point.lat, point.lon)
        } else {
            address?.to_owned()
        };

        let (mut label, mut point_note, point_source_label) = match row.point_basis.as_deref() {
            Some("house_number") => (
                text("步行至門牌位置", "Walk to house number"),
                Some(text("此點為市府門牌參考位置，候車請依班表所列路側。",
                    "This pin shows the approximate house-number location. Follow the timetable address for the pickup side of the street.")),
                Some(text("門牌資料", "Address source")),
            ),
            Some("road_intersection") => (
                text("步行至路口", "Walk to the intersection"),
                Some(text("此點為班表所列路口的參考位置。", "This pin marks the intersection named in the timetable.")),
                Some(text("路口資料", "Intersection source")),
            ),
            _ => (text("步行路線", "Walking directions"), None, None),
        };
        if let Some(reference) = &row.house_reference {
            label = text(
                "依班表地點查詢步行路線",
                "Walking directions to the printed location",
            );
            let sides = match reference["pickup_side"].as_str() {
                Some("opposite") => Some(("正對面", "across the street from it")),
                Some("diagonally_opposite") => {
                    Some(("斜對面", "diagonally across the street from it"))
                }
                Some("beside") => Some(("旁邊", "beside it")),
                Some("behind") => Some(("後方", "behind it")),
                Some("in_front") => Some(("前方", "in front of it")),
                _ => None,
            };
            if let (Some(address), Some((zh, en))) = (reference["address"].as_str(), sides) {
                point_note = Some(BilingualText {
                    zh: format!("圖釘標示參考門牌「{address}」，收運點在該門牌{zh}。"),
                    en: format!(
                        "The pin marks the reference house at {address}. The pickup is {en}."
                    ),
                });
            }
        }
        Some(PlaceDirections {
            destination,
            label,
            point_note,
            point_source_url: row.point_source_url.clone(),
            point_source_label,
        })
    }

    pub fn list(&self, filters: PlaceFilter) -> Result<Vec<PlaceEntry>, EditionError> {
        Ok(self.list_page(filters, 0)?.rows)
    }

    pub fn service_changed(&self, district: String, date: String) -> bool {
        date.parse::<LocalDate>().ok().is_some_and(|day| {
            trash_core::calendar::service_exception(
                self.data.calendar.as_ref(),
                &district,
                day.naive(),
            )
            .is_some()
        })
    }

    pub fn list_page(&self, filters: PlaceFilter, offset: u32) -> Result<PlacePage, EditionError> {
        let schedule = filters.kind == "schedule";
        let inventory = filters.inventory.filter(|_| filters.kind == "bins");
        let date = filters
            .date
            .as_deref()
            .filter(|_| schedule)
            .map(str::parse::<LocalDate>)
            .transpose()
            .map_err(|_| EditionError::InvalidContext)?
            .map(LocalDate::naive);
        let Some(snapshot) = self.data.snapshots.get(&filters.kind) else {
            return Ok(PlacePage {
                rows: vec![],
                next_offset: None,
            });
        };
        let reported = self
            .data
            .daily_routes
            .as_ref()
            .is_some_and(|routes| routes.reported_streams.is_some());
        let query = filters.query.to_lowercase();
        let records = &snapshot.records;
        let indexes: Box<dyn Iterator<Item = usize>> = if let Some(bounds) = &filters.bounds {
            if ![bounds.south, bounds.north, bounds.east, bounds.west]
                .iter()
                .all(|v| v.is_finite())
                || bounds.south > bounds.north
                || bounds.west > bounds.east
            {
                return Err(EditionError::InvalidContext);
            }
            let positions = self
                .mapped
                .get(&filters.kind)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let first = positions
                .partition_point(|&index| records[index].lat.unwrap_or_default() < bounds.south);
            let last = positions
                .partition_point(|&index| records[index].lat.unwrap_or_default() <= bounds.north);
            Box::new(positions[first..last].iter().copied().filter(|&i| {
                records[i]
                    .lon
                    .is_some_and(|lon| lon >= bounds.west && lon <= bounds.east)
            }))
        } else {
            Box::new(0..records.len())
        };
        let mut matches = indexes
            .map(|i| &records[i])
            .filter(|row| {
                (filters.district.is_empty() || row.district.as_ref() == Some(&filters.district))
                    && inventory.is_none_or(|requested| bin_inventory(row) == Some(requested))
                    && (!schedule
                        || filters.route.is_empty()
                        || row.route_id.as_ref() == Some(&filters.route))
                    && (query.is_empty()
                        || [
                            &row.addr,
                            &row.name,
                            &row.operator,
                            &row.permit,
                            &row.district,
                            &row.route,
                        ]
                        .into_iter()
                        .flatten()
                        .any(|value| value.to_lowercase().contains(&query)))
                    && date.is_none_or(|date| {
                        eligible(
                            row,
                            date,
                            &filters.stream,
                            &[],
                            self.data.calendar.as_ref(),
                            reported,
                        )
                    })
            })
            .skip(offset as usize);
        let limit = filters.limit.min(2000);
        let rows = matches
            .by_ref()
            .take(limit as usize)
            .map(|row| entry(&self.data.id, &filters.kind, row, snapshot))
            .collect();
        let next_offset = if limit != 0 && matches.next().is_some() {
            offset.checked_add(limit)
        } else {
            None
        };
        Ok(PlacePage { rows, next_offset })
    }

    pub fn bulky(&self) -> Result<Option<BulkyGuide>, EditionError> {
        self.bulky_for(String::new(), None)
    }

    pub fn bulky_for(
        &self,
        district: String,
        item: Option<String>,
    ) -> Result<Option<BulkyGuide>, EditionError> {
        #[derive(serde::Deserialize)]
        struct Guide {
            reviewed: String,
            item_types_reviewed: Option<String>,
            eligibility: Option<trash_core::Localized<String>>,
            prepare: Option<trash_core::Localized<String>>,
            pickup: Option<trash_core::Localized<String>>,
            channel: Vec<Channel>,
            sources: Vec<String>,
            #[serde(default)]
            item_rule: Vec<ItemRule>,
            #[serde(default)]
            item_types: Vec<ItemType>,
        }
        #[derive(serde::Deserialize)]
        struct ItemType {
            id: String,
            #[serde(default)]
            dictionary_items: Vec<String>,
            name: trash_core::Localized<String>,
            guidance: Option<trash_core::Localized<String>>,
            source_url: Option<String>,
            action_url: Option<String>,
            action_label: Option<trash_core::Localized<String>>,
            #[serde(default)]
            separate_service: bool,
        }
        #[derive(serde::Deserialize)]
        struct ItemRule {
            #[serde(rename = "type")]
            kind: String,
            district: Option<String>,
            guidance: trash_core::Localized<String>,
            source_url: String,
            action_url: Option<String>,
            action_label: Option<trash_core::Localized<String>>,
            #[serde(default)]
            separate_service: bool,
        }
        #[derive(serde::Deserialize)]
        struct Channel {
            district_en: Option<String>,
            kind: String,
            label: Option<trash_core::Localized<String>>,
            target: Option<String>,
            phone_display: Option<String>,
            detail: Option<trash_core::Localized<String>>,
            source_url: Option<String>,
            district: Option<String>,
            #[serde(default)]
            exclude_districts: Vec<String>,
        }
        let Some(value) = self.data.bulky.clone() else {
            return Ok(None);
        };
        let guide: Guide =
            serde_json::from_value(value).map_err(|_| EditionError::IncompatibleData)?;
        let selected = item.as_ref().and_then(|id| {
            guide
                .item_types
                .iter()
                .find(|kind| kind.id == *id || kind.dictionary_items.contains(id))
        });
        let hide_district = selected.is_some_and(|kind| kind.separate_service);
        let mut separate_service = hide_district;
        let mut instructions = Vec::new();
        if let Some(kind) = selected {
            for rule in guide.item_rule.iter().filter(|rule| {
                rule.kind == kind.id
                    && rule
                        .district
                        .as_ref()
                        .is_none_or(|name| district.is_empty() || district == *name)
            }) {
                separate_service |= rule.separate_service
                    && rule.district.as_ref().is_none_or(|name| district == *name);
                instructions.push(BulkyInstruction {
                    label: rule
                        .district
                        .as_ref()
                        .map(|name| BilingualText {
                            zh: name.clone(),
                            en: guide
                                .channel
                                .iter()
                                .find(|c| c.district.as_ref() == Some(name))
                                .and_then(|c| c.district_en.clone())
                                .unwrap_or_else(|| name.clone()),
                        })
                        .unwrap_or(BilingualText {
                            zh: "本縣市".into(),
                            en: "Municipal guidance".into(),
                        }),
                    detail: (&rule.guidance).into(),
                    source_url: rule.source_url.clone(),
                    action_url: rule.action_url.clone(),
                    action_label: rule.action_label.as_ref().map(BilingualText::from),
                });
            }
            if let (Some(guidance), Some(source)) = (&kind.guidance, &kind.source_url) {
                instructions.push(BulkyInstruction {
                    label: BilingualText {
                        zh: "全臺適用".into(),
                        en: "Across Taiwan".into(),
                    },
                    detail: guidance.into(),
                    source_url: source.clone(),
                    action_url: kind.action_url.clone(),
                    action_label: kind.action_label.as_ref().map(BilingualText::from),
                });
            }
        }
        let district_online = district.is_empty()
            && guide
                .channel
                .iter()
                .any(|c| c.district.is_some() && c.kind == "online");
        let mut source_urls = guide.sources;
        let channels = guide
            .channel
            .into_iter()
            .filter(|channel| {
                channel
                    .district
                    .as_ref()
                    .is_none_or(|name| name == &district)
                    && !channel.exclude_districts.contains(&district)
            })
            .map(|channel| {
                if let Some(source) = channel.source_url.filter(|url| !source_urls.contains(url)) {
                    source_urls.push(source);
                }
                BookingChannel {
                    kind: channel.kind,
                    label: channel.label.as_ref().map(BilingualText::from),
                    url: channel.target,
                    phone: channel.phone_display,
                    detail: channel.detail.as_ref().map(BilingualText::from),
                }
            })
            .collect();
        Ok(Some(BulkyGuide {
            national_reviewed: guide.item_types_reviewed,
            district_online,
            eligibility: guide.eligibility.as_ref().map(BilingualText::from),
            reviewed: guide.reviewed,
            types: guide
                .item_types
                .iter()
                .map(|kind| ItemLabel {
                    id: kind.id.clone(),
                    name: (&kind.name).into(),
                })
                .collect(),
            selected_type: selected.map(|kind| kind.id.clone()),
            separate_service,
            hide_district,
            prepare: guide.prepare.as_ref().map(BilingualText::from),
            pickup: guide.pickup.as_ref().map(BilingualText::from),
            channels,
            source_urls,
            instructions,
        }))
    }
}

#[derive(uniffi::Record)]
pub struct SavedStop {
    pub area: String,
    pub id: String,
}

#[derive(uniffi::Record)]
pub struct VisitEntry {
    pub place: PlaceEntry,
    pub saved: bool,
    pub service_date: String,
    pub start_minute: u16,
    pub end_minute: Option<u16>,
    pub distance_metres: Option<f64>,
    pub is_departure: bool,
    pub is_house_reference: bool,
    pub streams: Vec<String>,
}

#[derive(uniffi::Object)]
pub struct NearbyClock(UpcomingIndex);

#[derive(uniffi::Record)]
pub struct PickupSelection {
    pub indexes: Vec<u32>,
    pub radius: u32,
}

#[uniffi::export]
impl NearbyClock {
    pub fn at_minute(&self, minute: u16) -> PickupSelection {
        let (indexes, radius) = self.0.select(minute);
        PickupSelection {
            indexes: indexes.into_iter().map(|i| i as u32).collect(),
            radius,
        }
    }
}

#[derive(uniffi::Enum)]
pub enum PickupCoverage {
    MissingRegion,
    Unpublished,
    AddressOnly,
    Covered,
}

#[derive(uniffi::Record)]
pub struct NearbyResult {
    pub visits: Vec<VisitEntry>,
    pub preview_indexes: Vec<u32>,
    pub preview_radius: u32,
    pub clock: Arc<NearbyClock>,
    pub coverage: PickupCoverage,
    pub notice_urls: Vec<String>,
    pub notice: Vec<BilingualText>,
    pub evidence_urls: Vec<String>,
    pub uncertain: bool,
}

#[derive(uniffi::Record)]
pub struct NearbyRequest {
    pub context: Context,
    pub now_minute: u16,
    pub home: Option<Coordinates>,
    pub radius: f64,
    pub saved: Vec<SavedStop>,
}

#[uniffi::export]
pub fn nearby(
    regions: Vec<Arc<RegionalDirectory>>,
    request: NearbyRequest,
) -> Result<NearbyResult, EditionError> {
    let date = request
        .context
        .date
        .parse::<LocalDate>()
        .map_err(|_| EditionError::InvalidContext)?
        .naive();
    let point = request.home.map(Point::from);
    if point.is_some_and(|point| !point.valid()) || request.radius.is_nan() || request.radius < 0.0
    {
        return Err(EditionError::InvalidContext);
    }
    let mut saved = BTreeMap::<String, BTreeSet<String>>::new();
    for stop in request.saved {
        saved.entry(stop.area).or_default().insert(stop.id);
    }
    let result = nearby_visits(
        regions.iter().map(|region| &region.data),
        Nearby {
            date,
            home_area: &request.context.area,
            district: request.context.district.as_deref().unwrap_or_default(),
            point,
            radius: request.radius,
            saved: &saved,
        },
    );
    let coverage = match regions
        .iter()
        .find(|region| region.data.id == request.context.area)
    {
        None => PickupCoverage::MissingRegion,
        Some(region) => {
            let snapshots: Vec<_> = ["schedule", "facilities"]
                .iter()
                .filter_map(|kind| region.data.snapshots.get(*kind))
                .collect();
            if snapshots.is_empty() {
                PickupCoverage::Unpublished
            } else if point.is_some()
                && !snapshots.iter().any(|snapshot| {
                    snapshot.records.iter().any(|row| {
                        row.point().is_some()
                            && matches!(row.kind.as_deref(), None | Some("stop" | "timed_facility"))
                            && (row.kind.as_deref() == Some("timed_facility")
                                || request.context.district.as_deref().is_none_or(|name| {
                                    name.is_empty()
                                        || row.district.as_deref().is_none_or(|d| d == name)
                                }))
                    })
                })
            {
                PickupCoverage::AddressOnly
            } else {
                PickupCoverage::Covered
            }
        }
    };
    let clock = Arc::new(NearbyClock(UpcomingIndex::new(&result.visits)));
    let selected = clock.at_minute(request.now_minute);
    let catalogs = regions.iter().flat_map(|region| {
        ["schedule", "facilities"]
            .into_iter()
            .filter_map(|kind| region.data.snapshots.get(kind))
            .map(|snapshot| snapshot.catalog.clone())
    });
    Ok(NearbyResult {
        preview_indexes: selected.indexes,
        preview_radius: selected.radius,
        clock,
        coverage,
        notice_urls: result.notices.keys().cloned().collect(),
        notice: result.notices.values().map(BilingualText::from).collect(),
        uncertain: result.uncertain,
        evidence_urls: result
            .evidence
            .into_iter()
            .chain(result.notices.into_keys())
            .chain(catalogs)
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect(),
        visits: result
            .visits
            .into_iter()
            .map(|visit| VisitEntry {
                place: entry(
                    visit.area,
                    if visit.kind == "stop" {
                        "schedule"
                    } else {
                        "facilities"
                    },
                    visit.place,
                    visit.snapshot,
                ),
                saved: visit.saved,
                is_departure: visit.place.time_basis.as_deref() == Some("departure"),
                is_house_reference: visit.place.house_reference.is_some(),
                service_date: visit.service_date.to_string(),
                start_minute: visit.start,
                end_minute: visit.end,
                distance_metres: visit.metres.is_finite().then_some(visit.metres),
                streams: visit.streams,
            })
            .collect(),
    })
}

#[derive(uniffi::Enum)]
pub enum DestinationKind {
    Item,
    Route,
    Stop,
    Facility,
    Places,
    Agenda,
}

#[derive(uniffi::Record)]
pub struct PublicDestination {
    pub area: String,
    pub kind: DestinationKind,
    pub id: String,
    pub date: Option<String>,
    pub stream: Option<String>,
    pub language: Option<String>,
    pub district: Option<String>,
    #[uniffi(default = None)]
    pub item: Option<String>,
    #[uniffi(default = None)]
    pub condition: Option<String>,
    #[uniffi(default = None)]
    pub village: Option<String>,
    #[uniffi(default = None)]
    pub days: Option<String>,
}

#[uniffi::export]
pub fn read_destination(url: String) -> Option<PublicDestination> {
    use trash_core::destination::{Destination, Kind};
    let Destination {
        area,
        kind,
        id,
        date,
        stream,
        language,
        district,
        item,
        condition,
        village,
        days,
    } = Destination::from_url(&url)?;
    Some(PublicDestination {
        area,
        id,
        date,
        stream,
        language,
        district,
        item,
        condition,
        village,
        days,
        kind: match kind {
            Kind::Item => DestinationKind::Item,
            Kind::Route => DestinationKind::Route,
            Kind::Stop => DestinationKind::Stop,
            Kind::Facility => DestinationKind::Facility,
            Kind::Places => DestinationKind::Places,
            Kind::Agenda => DestinationKind::Agenda,
        },
    })
}

fn valid_reminder_occurrence(value: &str) -> bool {
    let Some((job, pickup)) = value.split_once(':') else {
        return false;
    };
    job.len() == 36
        && job.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
            }
        })
        && !pickup.starts_with('0')
        && pickup.bytes().all(|byte| byte.is_ascii_digit())
        && pickup.parse::<i64>().is_ok_and(|epoch| epoch > 0)
}

/// Returns the updated local tap history for a newly accepted occurrence.
#[uniffi::export]
pub fn record_reminder_occurrence(
    occurrence: String,
    mut history: Vec<String>,
) -> Option<Vec<String>> {
    const LIMIT: usize = 128;
    if !valid_reminder_occurrence(&occurrence) || history.contains(&occurrence) {
        return None;
    }
    history.retain(|entry| valid_reminder_occurrence(entry));
    history.drain(..history.len().saturating_sub(LIMIT - 1));
    history.push(occurrence);
    Some(history)
}

/// Existing web deployments support hash routes even before the app-link
/// redirect is published. Only translate validated, public destinations.
#[uniffi::export]
pub fn browser_fallback(url: String) -> Option<String> {
    let target = trash_core::destination::Destination::from_url(&url)?;
    Some(format!(
        "https://{}{}",
        trash_core::destination::HOST,
        target.web_fragment()?
    ))
}

#[uniffi::export]
pub fn public_link(destination: PublicDestination) -> Option<String> {
    use trash_core::destination::{Destination, Kind};
    let PublicDestination {
        area,
        kind,
        id,
        date,
        stream,
        language,
        district,
        item,
        condition,
        village,
        days,
    } = destination;
    Destination {
        area,
        id,
        date,
        stream,
        language,
        district,
        item,
        condition,
        village,
        days,
        kind: match kind {
            DestinationKind::Item => Kind::Item,
            DestinationKind::Route => Kind::Route,
            DestinationKind::Stop => Kind::Stop,
            DestinationKind::Facility => Kind::Facility,
            DestinationKind::Places => Kind::Places,
            DestinationKind::Agenda => Kind::Agenda,
        },
    }
    .public_url()
}

#[derive(uniffi::Record)]
pub struct FleetFeed {
    pub adapter: String,
    pub url: String,
    pub interval: u32,
    pub official_url: String,
}

#[derive(uniffi::Record)]
pub struct TruckFix {
    pub plate: String,
    pub route: String,
    pub address: String,
    pub point: Coordinates,
    pub observed_ms: i64,
}

#[derive(uniffi::Record)]
pub struct FleetReport {
    pub retrieved_ms: i64,
    pub relay_retrieved_ms: Option<i64>,
    pub fresh: Vec<TruckFix>,
    pub stale: Vec<TruckFix>,
    pub ambiguous: u32,
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn fleet_feed(&self) -> Option<FleetFeed> {
        let feed = self.data.fleet.as_ref()?;
        Some(FleetFeed {
            adapter: feed.adapter.clone(),
            url: feed.url.clone(),
            interval: feed.min_interval_seconds,
            official_url: feed.fallback_url.clone(),
        })
    }
}

#[uniffi::export]
pub fn decode_fleet(
    feed: FleetFeed,
    data: Vec<u8>,
    retrieved_ms: i64,
) -> Result<FleetReport, EditionError> {
    let data = serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?;
    let report = trash_core::fleet::observations(&data, &feed.adapter, feed.interval, retrieved_ms)
        .map_err(|_| EditionError::IncompatibleData)?;
    Ok(FleetReport {
        retrieved_ms,
        relay_retrieved_ms: report.publisher_retrieved_ms,
        fresh: report.observed.into_iter().map(truck_fix).collect(),
        stale: report.stale.into_iter().map(truck_fix).collect(),
        ambiguous: report.ambiguous as u32,
    })
}

#[uniffi::export]
pub fn fleet_fresh(observed_at_ms: i64, interval_seconds: u32, now: i64) -> bool {
    trash_core::fleet::is_fresh(observed_at_ms, interval_seconds, now)
}

#[derive(uniffi::Object)]
pub struct BoundaryIndex(Boundaries);

#[uniffi::export]
impl BoundaryIndex {
    #[uniffi::constructor]
    pub fn open(data: Vec<u8>) -> Result<Arc<Self>, EditionError> {
        Ok(Arc::new(Self(
            serde_json::from_slice(&data).map_err(|_| EditionError::IncompatibleData)?,
        )))
    }

    pub fn search_center(&self, area: String, district: String) -> Option<Coordinates> {
        self.0.center(&area, &district).map(Into::into)
    }

    pub fn locality(&self, point: Coordinates, accuracy: f64, manual: bool) -> Option<Locality> {
        self.0
            .resolve(point.into(), accuracy, manual)
            .map(|value| Locality {
                area: value.area,
                district: value.district,
            })
    }
}

/// A device-local foreground timer. It does not create a scheduled push job.
#[uniffi::export]
pub fn tracker_due(date: String, time: String, minutes: u32) -> Option<i64> {
    if minutes > 60 {
        return None;
    }
    let day = date.parse::<LocalDate>().ok()?.naive();
    let start = trash_core::visits::timetable_minute(&time)?;
    let utc_midnight = day.and_hms_opt(0, 0, 0)?.and_utc().timestamp();
    Some(utc_midnight - 28800 + (i64::from(start) - i64::from(minutes)) * 60)
}

#[derive(uniffi::Record)]
pub struct RoutePath {
    pub segments: Vec<Vec<Coordinates>>,
    pub official: bool,
    pub source_url: String,
    pub license_url: Option<String>,
    pub attribution: Option<String>,
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn shape_asset(&self, route: String, date: String, stream: String) -> Option<String> {
        let date = date.parse::<LocalDate>().ok()?.naive();
        let snapshot = self.data.snapshots.get("schedule")?;
        let stream = if stream == "general" {
            "garbage"
        } else {
            stream.as_str()
        };
        let index = trash_core::calendar::weekday(date);
        let mut matches = snapshot.street_shapes.iter().filter(|shape| {
            shape.route == route
                && shape.stream == stream
                && shape.run.is_empty()
                && date >= shape.valid_from
                && date <= shape.valid_through
                && shape.weekdays.contains(&index)
        });
        let shape = matches.next()?;
        matches.next().is_none().then(|| shape.asset.clone())
    }

    pub fn route_path(&self, route: String) -> Option<RoutePath> {
        let snapshot = self.data.snapshots.get("schedule")?;
        let mut runs = BTreeMap::<Option<&str>, Vec<&Place>>::new();
        for row in snapshot.records.iter().filter(|row| {
            row.route_id.as_ref() == Some(&route)
                && row.route_complete != Some(false)
                && row.time_basis.as_deref() != Some("superseded")
        }) {
            runs.entry(row.run.as_deref()).or_default().push(row);
        }
        let mut segments = Vec::new();
        for mut run in runs.into_values() {
            run.sort_by(|a, b| a.sequence.cmp(&b.sequence).then(a.time.cmp(&b.time)));
            for mapped in run.split(|row| row.point().is_none() || row.sequence.is_none()) {
                let points: Vec<_> = mapped
                    .iter()
                    .filter_map(|row| row.point())
                    .map(Into::into)
                    .collect();
                if points.len() > 1 {
                    segments.push(points);
                }
            }
        }
        Some(RoutePath {
            segments,
            official: false,
            source_url: snapshot.catalog.clone(),
            license_url: snapshot.license_url.clone(),
            attribution: snapshot.attribution.clone(),
        })
    }
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn official_route_path(
        &self,
        route: String,
        date: String,
        stream: String,
    ) -> Result<RoutePath, EditionError> {
        let asset = self
            .shape_asset(route, date, stream)
            .ok_or(EditionError::MissingData)?;
        let data: serde_json::Value = serde_json::from_slice(&self.release.read(&asset)?)
            .map_err(|_| EditionError::IncompatibleData)?;
        let snapshot = self
            .data
            .snapshots
            .get("schedule")
            .ok_or(EditionError::MissingData)?;
        let reference = snapshot
            .street_shapes
            .iter()
            .find(|shape| shape.asset == asset)
            .ok_or(EditionError::MissingData)?;
        let geometry = &data["geometry"];
        if geometry["type"] != "MultiLineString" {
            return Err(EditionError::IncompatibleData);
        }
        let lines: Vec<Vec<(f64, f64)>> = serde_json::from_value(geometry["coordinates"].clone())
            .map_err(|_| EditionError::IncompatibleData)?;
        if lines.iter().any(|line| {
            line.len() < 2 || line.iter().any(|&(lon, lat)| !(Point { lat, lon }).valid())
        }) {
            return Err(EditionError::IncompatibleData);
        }
        Ok(RoutePath {
            official: true,
            segments: lines
                .into_iter()
                .map(|line| {
                    line.into_iter()
                        .map(|(lon, lat)| Coordinates { lat, lon })
                        .collect()
                })
                .collect(),
            source_url: reference.source_url.clone(),
            license_url: Some(reference.license_url.clone()),
            attribution: Some(reference.attribution.clone()),
        })
    }
}

#[uniffi::export]
impl Release {
    pub fn official_route_path(
        &self,
        area: String,
        route: String,
        date: String,
        stream: String,
    ) -> Result<RoutePath, EditionError> {
        self.open_region(area)?
            .official_route_path(route, date, stream)
    }
}

#[derive(uniffi::Record)]
pub struct EstimatedWindow {
    pub start: String,
    pub end: String,
    pub retrieved_ms: i64,
    pub expires_ms: i64,
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn assessment_feed(&self) -> Option<FleetFeed> {
        let estimates = self.data.live_review.estimates.as_ref()?;
        Some(FleetFeed {
            adapter: estimates.adapter.clone(),
            url: estimates.url.clone(),
            interval: estimates.min_interval_seconds,
            official_url: estimates.fallback_url.clone(),
        })
    }

    pub fn observed_stop(
        &self,
        id: String,
        date: String,
        stream: String,
        fixes: Vec<TruckFix>,
        now: i64,
    ) -> Option<TruckFix> {
        let index = *self.by_id.get(&("schedule".into(), id))?;
        let stop = self.data.snapshots.get("schedule")?.records.get(index)?;
        let date = date.parse::<LocalDate>().ok()?.naive();
        let fixes = fixes.into_iter().map(vehicle).collect::<Vec<_>>();
        let matched = trash_core::stop_live::at_stop(&self.data, stop, date, &stream, &fixes, now)?;
        Some(truck_fix(matched))
    }

    pub fn city_estimate_active(&self, id: String, date: String, stream: String, now: i64) -> bool {
        let Some(index) = self.by_id.get(&("schedule".into(), id)) else {
            return false;
        };
        let Ok(date) = date.parse::<LocalDate>() else {
            return false;
        };
        let Some(stop) = self
            .data
            .snapshots
            .get("schedule")
            .and_then(|snapshot| snapshot.records.get(*index))
        else {
            return false;
        };
        trash_core::stop_live::city_estimate_active(&self.data, stop, date.naive(), &stream, now)
    }

    pub fn city_assessment(
        &self,
        id: String,
        date: String,
        stream: String,
        snapshot: Arc<CityFleetSnapshot>,
        reports: Vec<Vec<TruckFix>>,
        now: i64,
    ) -> Option<CityFleetAssessment> {
        let index = *self.by_id.get(&("schedule".into(), id))?;
        let stop = self.data.snapshots.get("schedule")?.records.get(index)?;
        let date = date.parse::<LocalDate>().ok()?.naive();
        let state = snapshot.data.assess(
            &self.data,
            stop,
            date,
            &stream,
            &vehicle_reports(reports),
            now,
        )?;
        let window = |value: trash_core::stop_live::CityEstimate| EstimatedWindow {
            start: value.start,
            end: value.end,
            retrieved_ms: snapshot.received,
            expires_ms: value.expires_ms,
        };
        use trash_core::stop_live::AssignmentIssue;
        Some(CityFleetAssessment {
            assignment_note: state.assignment_issue.map(|issue| match issue {
                AssignmentIssue::Ambiguous => BilingualText {
                    zh: "市府回報無法確認是哪一班車。".into(),
                    en: "The city reports could match multiple visits.".into(),
                },
                AssignmentIssue::Unassigned => BilingualText {
                    zh: "市府最新資料沒有列出此班次的車輛，可參考上方班表。".into(),
                    en: "The latest city report has no vehicle assignment for this pickup. See the timetable above.".into(),
                },
            }),
            estimate: state.estimate.map(window),
            observation: state.observation.map(wrap_line_observation),
            prediction: state.prediction.map(window),
            previous_stop: state.previous_stop,
        })
    }
}

#[derive(uniffi::Object)]
pub struct CityFleetSnapshot {
    data: trash_core::stop_live::CitySnapshot,
    received: i64,
}

#[uniffi::export]
impl CityFleetSnapshot {
    pub fn received_ms(&self) -> i64 {
        self.received
    }
}

#[uniffi::export]
pub fn decode_city_fleet(
    data: Vec<u8>,
    started: i64,
    received: i64,
    response_date: Option<String>,
    response_age: Option<String>,
) -> Option<Arc<CityFleetSnapshot>> {
    let payload = serde_json::from_slice(&data).ok()?;
    let data = trash_core::stop_live::CitySnapshot::new(
        &payload,
        trash_core::stop_live::CityReceipt {
            started,
            received,
            response_date,
            response_age,
        },
    )?;
    Some(Arc::new(CityFleetSnapshot { data, received }))
}

#[derive(uniffi::Record)]
pub struct CityFleetAssessment {
    pub assignment_note: Option<BilingualText>,
    pub estimate: Option<EstimatedWindow>,
    pub observation: Option<StopLineObservation>,
    pub prediction: Option<EstimatedWindow>,
    pub previous_stop: Option<String>,
}

#[derive(uniffi::Record)]
pub struct StopRouteProgress {
    pub stop_id: String,
    pub sequence: u32,
    pub remaining: u32,
    pub passed: bool,
}

#[derive(uniffi::Record)]
pub struct StopLineObservation {
    pub previous_stop: Option<String>,
    pub vehicle: TruckFix,
    pub progress: Option<StopRouteProgress>,
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn reviewed_line(
        &self,
        id: String,
        date: String,
        stream: String,
        now: i64,
    ) -> Option<String> {
        let index = *self.by_id.get(&("schedule".into(), id))?;
        let stop = self.data.snapshots.get("schedule")?.records.get(index)?;
        trash_core::stop_live::new_taipei_route(
            &self.data,
            stop,
            date.parse::<LocalDate>().ok()?.naive(),
            &stream,
            now,
        )
    }

    pub fn line_observation(
        &self,
        id: String,
        date: String,
        stream: String,
        data: Vec<u8>,
        now: i64,
    ) -> Option<StopLineObservation> {
        let index = *self.by_id.get(&("schedule".into(), id))?;
        let stop = self.data.snapshots.get("schedule")?.records.get(index)?;
        let result = trash_core::stop_live::new_taipei_line_observation(
            &self.data,
            stop,
            date.parse::<LocalDate>().ok()?.naive(),
            &stream,
            &data,
            now,
        )?;
        Some(wrap_line_observation(result))
    }

    pub fn chiayi_observation(
        &self,
        id: String,
        date: String,
        stream: String,
        reports: Vec<Vec<TruckFix>>,
        now: i64,
    ) -> Option<ChiayiObservation> {
        let index = *self.by_id.get(&("schedule".into(), id))?;
        let stop = self.data.snapshots.get("schedule")?.records.get(index)?;
        let state = trash_core::stop_live::chiayi_sighting(
            &self.data,
            stop,
            date.parse::<LocalDate>().ok()?.naive(),
            &stream,
            &vehicle_reports(reports),
            now,
        )?;
        let crossing = state.crossing.map(|position| match position {
            trash_core::stop_live::CrossingPosition::Near => CrossingPosition::Near,
            trash_core::stop_live::CrossingPosition::North => CrossingPosition::North,
            trash_core::stop_live::CrossingPosition::South => CrossingPosition::South,
            trash_core::stop_live::CrossingPosition::Street => CrossingPosition::Street,
        });
        Some(ChiayiObservation {
            vehicle: truck_fix(state.vehicle),
            crossing,
            southbound: state.southbound,
        })
    }

    pub fn assigned_line_observation(
        &self,
        id: String,
        date: String,
        stream: String,
        reports: Vec<Vec<TruckFix>>,
        now: i64,
    ) -> Option<StopLineObservation> {
        let index = *self.by_id.get(&("schedule".into(), id))?;
        let stop = self.data.snapshots.get("schedule")?.records.get(index)?;
        let interval = self.data.fleet.as_ref()?.min_interval_seconds;
        trash_core::stop_live::tainan_line_observation(
            &self.data,
            stop,
            date.parse::<LocalDate>().ok()?.naive(),
            &stream,
            &vehicle_reports(reports),
            interval,
            now,
        )
        .map(wrap_line_observation)
    }
}

#[derive(uniffi::Enum)]
pub enum CrossingPosition {
    Near,
    North,
    South,
    Street,
}

#[derive(uniffi::Record)]
pub struct ChiayiObservation {
    pub vehicle: TruckFix,
    pub crossing: Option<CrossingPosition>,
    pub southbound: bool,
}

fn truck_fix(vehicle: trash_core::fleet::Vehicle) -> TruckFix {
    TruckFix {
        plate: vehicle.id,
        route: vehicle.route,
        address: vehicle.address,
        point: vehicle.point.into(),
        observed_ms: vehicle.observed_at_ms,
    }
}

fn vehicle_reports(reports: Vec<Vec<TruckFix>>) -> Vec<Vec<trash_core::fleet::Vehicle>> {
    reports
        .into_iter()
        .map(|fixes| fixes.into_iter().map(vehicle).collect())
        .collect()
}

fn vehicle(fix: TruckFix) -> trash_core::fleet::Vehicle {
    trash_core::fleet::Vehicle {
        id: fix.plate,
        route: fix.route,
        address: fix.address,
        point: fix.point.into(),
        observed_at_ms: fix.observed_ms,
    }
}

fn wrap_line_observation(result: trash_core::stop_live::LineObservation) -> StopLineObservation {
    StopLineObservation {
        previous_stop: result.previous_stop,
        vehicle: truck_fix(result.vehicle),
        progress: result.progress.map(|progress| StopRouteProgress {
            stop_id: progress.stop_id,
            sequence: progress.sequence,
            remaining: progress.remaining,
            passed: progress.passed,
        }),
    }
}

#[derive(uniffi::Object, Default)]
pub struct FleetPollGate(std::sync::Mutex<trash_core::fleet::PollCadence>);

#[uniffi::export]
impl FleetPollGate {
    #[uniffi::constructor]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reserve(&self, url: String, interval_seconds: u32, now: u64) -> u64 {
        self.0.lock().unwrap().reserve(url, interval_seconds, now)
    }

    pub fn finish(
        &self,
        url: String,
        interval_seconds: u32,
        monotonic: u64,
        wall: i64,
        accepted: bool,
        retry_after: Option<String>,
    ) {
        self.0.lock().unwrap().finish(
            &url,
            interval_seconds,
            monotonic,
            wall,
            accepted,
            retry_after.as_deref(),
        );
    }
}
