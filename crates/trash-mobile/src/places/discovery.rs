use super::*;
use std::collections::HashSet;
use trash_core::visits::{place_search_text, timetable_minute};

#[derive(uniffi::Record)]
pub struct DirectoryContext {
    pub city_name: String,
    pub village: String,
    pub days: Vec<u8>,
    pub saved_only: bool,
    pub saved: Vec<String>,
    pub today: String,
    pub minute: u16,
    pub origin: Option<Coordinates>,
}

#[derive(uniffi::Record)]
pub struct DirectoryResults {
    pub page: PlacePage,
    pub total: u32,
    pub next_date: Option<String>,
}

#[derive(uniffi::Record)]
pub struct VisitDetail {
    pub scheduled: bool,
    pub junction_streets: Vec<String>,
    pub note: BilingualText,
    pub materials: Vec<String>,
    pub source: Option<String>,
    pub ordered: bool,
    pub complete: bool,
    pub stops: Vec<PlaceEntry>,
}

impl RegionalDirectory {
    fn english_district(&self, district: &str) -> &str {
        self.data
            .daily_routes
            .as_ref()
            .and_then(|r| r.district_names.get(district))
            .map(String::as_str)
            .or_else(|| {
                self.data
                    .calendar
                    .as_ref()?
                    .district
                    .iter()
                    .find(|r| r.name.as_deref() == Some(district))?
                    .name_en
                    .as_deref()
            })
            .unwrap_or("")
    }
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn discover(
        &self,
        filters: PlaceFilter,
        context: DirectoryContext,
        offset: u32,
    ) -> Result<DirectoryResults, EditionError> {
        let date = filters
            .date
            .as_ref()
            .map(|s| s.parse::<LocalDate>().map(|d| d.naive()))
            .transpose()
            .map_err(|_| EditionError::InvalidContext)?;
        if filters.kind == "reviewed-routes" {
            let rows = date
                .zip(self.data.snapshots.get("schedule"))
                .map(|(day, snapshot)| {
                    let minute = if filters.date.as_deref() == Some(&context.today) {
                        context.minute
                    } else {
                        0
                    };
                    trash_core::stop_live::reviewed_previews(
                        &self.data,
                        day,
                        &filters.stream,
                        &filters.district,
                        &filters.route,
                        &context.days,
                        minute,
                    )
                    .into_iter()
                    .map(|r| entry(&self.data.id, "schedule", r, snapshot))
                    .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            return Ok(DirectoryResults {
                total: rows.len() as u32,
                next_date: None,
                page: PlacePage {
                    rows,
                    next_offset: None,
                },
            });
        }
        let schedule = filters.kind == "schedule";
        let reported = self
            .data
            .daily_routes
            .as_ref()
            .is_some_and(|r| r.reported_streams.is_some());
        let query = place_search_text(filters.query.trim());
        let origin: Option<Point> = context.origin.map(Point::from).filter(|p| p.valid());
        let saved: HashSet<_> = context.saved.iter().map(String::as_str).collect();
        let snap = self.data.snapshots.get(&filters.kind);
        let indices = if let Some(b) = &filters.bounds {
            if ![b.south, b.north, b.west, b.east]
                .iter()
                .all(|v| v.is_finite())
                || b.south > b.north
                || b.west > b.east
            {
                return Err(EditionError::InvalidContext);
            }
            let mapped = self
                .mapped
                .get(&filters.kind)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let rows = snap.map(|s| s.records.as_slice()).unwrap_or_default();
            let start = mapped.partition_point(|&i| rows[i].lat.unwrap_or_default() < b.south);
            let end = mapped.partition_point(|&i| rows[i].lat.unwrap_or_default() <= b.north);
            mapped[start..end]
                .iter()
                .copied()
                .filter(|&i| rows[i].lon.is_some_and(|x| x >= b.west && x <= b.east))
                .collect::<Vec<_>>()
        } else {
            (0..snap.map_or(0, |s| s.records.len())).collect()
        };
        let mut results = vec![];
        let mut candidates = vec![];
        let material = if filters.stream == "general" {
            "garbage"
        } else {
            &filters.stream
        };
        if let Some(snap) = snap {
            for i in indices {
                let row = &snap.records[i];
                let district = row.district.as_deref().unwrap_or_default();
                if (!filters.district.is_empty() && district != filters.district)
                    || (!context.village.is_empty()
                        && row.village.as_deref() != Some(&context.village))
                    || (schedule
                        && !filters.route.is_empty()
                        && row.route_id.as_deref() != Some(&filters.route))
                    || (filters.kind == "bins"
                        && filters
                            .inventory
                            .is_some_and(|k| bin_inventory(row) != Some(k)))
                    || (schedule && context.saved_only && !saved.contains(row.id.as_str()))
                {
                    continue;
                }
                if !query.is_empty() {
                    let full = format!(
                        "{}{}{}{}",
                        context.city_name,
                        district,
                        row.village.as_deref().unwrap_or_default(),
                        row.addr.as_deref().unwrap_or_default()
                    );
                    let search = [
                        row.addr.as_deref(),
                        row.name.as_deref(),
                        row.operator.as_deref(),
                        row.permit.as_deref(),
                        row.route.as_deref(),
                        row.route_id.as_deref(),
                        row.village.as_deref(),
                        Some(district),
                        Some(self.english_district(district)),
                        Some(&full),
                    ];
                    if !search
                        .into_iter()
                        .flatten()
                        .any(|v| place_search_text(v).contains(&query))
                    {
                        continue;
                    }
                }
                if schedule {
                    if let Some(day) = date {
                        candidates.push(row);
                        if !eligible(
                            row,
                            day,
                            &filters.stream,
                            &context.days,
                            self.data.calendar.as_ref(),
                            reported,
                        ) {
                            continue;
                        }
                        if filters.date.as_deref() == Some(&context.today)
                            && row
                                .end_time
                                .as_ref()
                                .or(row.time.as_ref())
                                .and_then(|v| timetable_minute(v))
                                .is_none_or(|t| t < context.minute)
                        {
                            continue;
                        }
                    } else if row.time_basis.as_deref() == Some("superseded")
                        || (!material.is_empty()
                            && row
                                .days
                                .as_ref()
                                .and_then(|d| d.get(material))
                                .is_none_or(Vec::is_empty))
                    {
                        continue;
                    }
                }
                let distance = origin
                    .zip(row.point())
                    .map_or(f64::INFINITY, |(a, b)| a.distance(b));
                results.push((i, distance));
            }
            results.sort_by(|(a, da), (b, db)| {
                let x = &snap.records[*a];
                let y = &snap.records[*b];
                da.total_cmp(db)
                    .then_with(|| x.time.cmp(&y.time))
                    .then_with(|| x.district.cmp(&y.district))
                    .then_with(|| x.addr.cmp(&y.addr))
                    .then(a.cmp(b))
            });
        }
        let next_date = date
            .filter(|_| schedule && results.is_empty() && !candidates.is_empty())
            .and_then(|day| {
                (1..=7).filter_map(|n| offset_date(day, n)).find(|&next| {
                    candidates.iter().any(|r| {
                        eligible(
                            r,
                            next,
                            &filters.stream,
                            &context.days,
                            self.data.calendar.as_ref(),
                            reported,
                        )
                    })
                })
            })
            .map(|day| day.to_string());
        let limit = filters.limit.clamp(1, 2000) as usize;
        let start = (offset as usize).min(results.len());
        let end = (start + limit).min(results.len());
        let rows = snap
            .map(|s| {
                results[start..end]
                    .iter()
                    .map(|(i, _)| entry(&self.data.id, &filters.kind, &s.records[*i], s))
                    .collect()
            })
            .unwrap_or_default();
        Ok(DirectoryResults {
            total: results.len() as u32,
            next_date,
            page: PlacePage {
                rows,
                next_offset: (end < results.len()).then_some(end as u32),
            },
        })
    }

    pub fn visit_detail(
        &self,
        id: String,
        date: String,
        stream: String,
        days: Vec<u8>,
    ) -> Option<VisitDetail> {
        let day = date.parse::<LocalDate>().ok()?.naive();
        let snap = self.data.snapshots.get("schedule")?;
        let row = &snap.records[*self.by_id.get(&("schedule".into(), id))?];
        let cal = self.data.calendar.as_ref();
        let reported = self
            .data
            .daily_routes
            .as_ref()
            .is_some_and(|r| r.reported_streams.is_some());
        let scheduled = eligible(row, day, &stream, &days, cal, reported);
        let changed = trash_core::calendar::service_exception(
            cal,
            row.district.as_deref().unwrap_or_default(),
            day,
        );
        let material = if stream == "general" {
            "garbage"
        } else {
            &stream
        };
        let conflicting = row
            .days_correction
            .as_ref()
            .and_then(|c| c.get(material))
            .is_some_and(|c| {
                c.unconfirmed_days
                    .contains(&trash_core::calendar::weekday(day))
                    && c.verified_from.is_some_and(|from| day >= from)
            });
        let scheduled = scheduled && !conflicting;
        let note = if let Some(change) = changed {
            BilingualText::from(&change.note)
        } else if conflicting {
            text(
                "官方資料的收運日有差異，請核對最新公告。",
                "Official sources disagree about service on this day.",
            )
        } else if row.time_basis.as_deref() == Some("superseded") {
            text(
                "地方班表已修正此班次。",
                "A newer municipal timetable supersedes this visit.",
            )
        } else if let Some(year) = row
            .service_year
            .filter(|y| !date.starts_with(&y.to_string()))
        {
            text(
                &format!("此班表適用於 {year} 年，所選年份尚待確認。"),
                &format!(
                    "This timetable covers {year}. Service in the selected year is unconfirmed."
                ),
            )
        } else if row.service_months.as_ref().is_some_and(|months| {
            date.get(5..7)
                .and_then(|m| m.parse::<u32>().ok())
                .is_some_and(|month| !months.contains(&month))
        }) {
            text(
                "所選日期在已公布的季節性收運月份之外。",
                "The selected date is outside the published seasonal service months.",
            )
        } else if !days.is_empty() && !days.contains(&trash_core::calendar::weekday(day)) {
            text(
                "所選日期不在此物品的收運日內。",
                "This date is outside the pickup days for the selected item.",
            )
        } else if !scheduled {
            text(
                "所選日期或類別未列入此班次。",
                "This visit is outside the confirmed schedule for the selected date and material.",
            )
        } else {
            match row.time_basis.as_deref() {
                Some("route_departure" | "departure") => {
                    text("路線發車時間", "Route departure time")
                }
                Some("earliest" | "earliest_time") => {
                    text("最早開始時間", "Earliest published start")
                }
                Some("route_window") => {
                    text("路線服務時段", "Published service window for this route")
                }
                _ if row.visit_kind.as_deref() == Some("segment") => {
                    text("路段班表時間", "Scheduled time for the street segment")
                }
                _ if row.visit_kind.as_deref() == Some("locality") => {
                    text("社區班表時間", "Scheduled time for this locality")
                }
                _ => text("表定收運時間", "Scheduled pickup time"),
            }
        };
        let ordered = row.route_order_known != Some(false)
            && row.sequence.is_some()
            && row.route_id.is_some();
        let mut route: Vec<_> = if ordered {
            snap.records
                .iter()
                .filter(|r| {
                    r.route_id == row.route_id
                        && r.run == row.run
                        && (r.id == row.id || eligible(r, day, &stream, &days, cal, reported))
                })
                .collect()
        } else {
            vec![]
        };
        route.sort_by(|a, b| a.sequence.cmp(&b.sequence).then(a.time.cmp(&b.time)));
        let materials = ["general", "food", "recycling"]
            .into_iter()
            .filter(|m| eligible(row, day, m, &days, cal, reported))
            .map(str::to_owned)
            .collect();
        let junction = if row.lat.is_none()
            && row.lon.is_none()
            && row.time_basis.as_deref() != Some("superseded")
            && !matches!(row.visit_kind.as_deref(), Some("segment" | "locality"))
        {
            crate::junction::junction_streets(
                row.addr.as_deref().unwrap_or(""),
                &self.data.id,
                row.district.as_deref().unwrap_or(""),
            )
        } else {
            None
        };
        Some(VisitDetail {
            junction_streets: junction.unwrap_or_default(),
            scheduled,
            note,
            materials,
            ordered,
            complete: row.route_complete != Some(false),
            source: changed
                .map(|c| c.source_url.clone())
                .or_else(|| row.timetable_source_url.clone())
                .or_else(|| row.source_url.clone()),
            stops: route
                .into_iter()
                .map(|r| entry(&self.data.id, "schedule", r, snap))
                .collect(),
        })
    }
}

#[uniffi::export]
pub fn place_distance(origin: Coordinates, destination: Coordinates) -> u32 {
    Point::from(origin)
        .distance(Point::from(destination))
        .round() as u32
}

#[derive(uniffi::Record)]
pub struct PickupHandoff {
    pub url: String,
    pub title: BilingualText,
    pub note: Option<BilingualText>,
}

fn handoff(action: &trash_core::visits::PickupAction) -> Option<PickupHandoff> {
    action.url.starts_with("https://").then(|| PickupHandoff {
        url: action.url.clone(),
        title: BilingualText::from(&action.title),
        note: action.note.as_ref().map(BilingualText::from),
    })
}

#[uniffi::export]
impl Edition {
    pub fn pickup_services(&self, area: String, district: String) -> Vec<PickupHandoff> {
        let Some(city) = self.sorting.guide.pickup_services.get(&area) else {
            return vec![];
        };
        city.get(&district)
            .or_else(|| city.get(""))
            .into_iter()
            .flatten()
            .filter_map(handoff)
            .collect()
    }
}

#[uniffi::export]
impl RegionalDirectory {
    pub fn pickup_handoffs(
        &self,
        id: String,
        date: String,
        stream: String,
        today: String,
    ) -> Vec<PickupHandoff> {
        if date != today {
            return vec![];
        }
        let Ok(day) = date.parse::<LocalDate>() else {
            return vec![];
        };
        let material = if stream == "garbage" {
            "general"
        } else {
            &stream
        };
        self.data
            .pickup_actions
            .get(&id)
            .into_iter()
            .flatten()
            .filter(|s| {
                s.stream.as_deref() == Some(material)
                    && s.days.as_ref().is_some_and(|days| {
                        days.contains(&trash_core::calendar::weekday(day.naive()))
                    })
                    && s.from.as_ref().is_none_or(|from| date >= *from)
                    && s.through.as_ref().is_none_or(|until| date <= *until)
            })
            .filter_map(handoff)
            .collect()
    }
}
