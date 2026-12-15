use trash_core::rules::{RuleFile, RuleQuery};
use wasm_bindgen::prelude::*;

/// Resolve a single area's published rule file. Use JSON null for an uncovered area.
#[wasm_bindgen]
pub fn resolve_rules(
    rules_json: &str,
    area: &str,
    item: &str,
    date: &str,
    district: Option<String>,
    village: Option<String>,
    condition: Option<String>,
) -> Result<String, JsError> {
    let Some(rules) = serde_json::from_str::<Option<RuleFile>>(rules_json)? else {
        return Ok("[]".into());
    };
    rules.validate().map_err(|e| JsError::new(&e))?;
    let selected = RuleQuery {
        area,
        item,
        date: date.parse().map_err(|e: String| JsError::new(&e))?,
        district: district.as_deref().filter(|v| !v.is_empty()),
        village: village.as_deref().filter(|v| !v.is_empty()),
        condition: condition.as_deref().filter(|v| !v.is_empty()),
    };
    let candidates = rules
        .resolve_guidance(selected)
        .map_err(|e| JsError::new(&e))?;
    Ok(serde_json::to_string(&candidates)?)
}

/// Resolve both the selectable branches and the published source-name preference.
#[wasm_bindgen]
pub fn item_verdict(
    rules_json: &str,
    area: &str,
    item: &str,
    date: &str,
    district: &str,
    village: &str,
    condition: &str,
    chinese_name: &str,
) -> Result<String, JsError> {
    let file: RuleFile = serde_json::from_str(rules_json)?;
    file.validate().map_err(|error| JsError::new(&error))?;
    let candidates = file
        .resolve_guidance(RuleQuery {
            area,
            item,
            date: date.parse().map_err(|error: String| JsError::new(&error))?,
            district: Some(district).filter(|value| !value.is_empty()),
            village: Some(village).filter(|value| !value.is_empty()),
            condition: Some(condition).filter(|value| !value.is_empty()),
        })
        .map_err(|error| JsError::new(&error))?;
    let preferred = condition
        .is_empty()
        .then(|| trash_core::guidance::exact_catalog_pickup(chinese_name, &candidates))
        .flatten();
    let records = preferred
        .map(|index| &candidates[index..index + 1])
        .unwrap_or(&candidates);
    let selected = preferred
        .and_then(|index| candidates[index].rule.condition.as_deref())
        .unwrap_or(condition);
    Ok(serde_json::to_string(
        &serde_json::json!({"candidates": candidates, "records": records, "condition": selected}),
    )?)
}

#[wasm_bindgen]
pub fn shared_day_plan(
    calendar: &str,
    routes: &str,
    district: &str,
    date: &str,
) -> Result<String, JsError> {
    let calendar = serde_json::from_str::<Option<trash_core::calendar::Calendar>>(calendar)?;
    let routes = serde_json::from_str::<Option<trash_core::calendar::DailyRoutes>>(routes)?;
    let date = date
        .parse::<trash_core::rules::LocalDate>()
        .map_err(|error| JsError::new(&error))?;
    Ok(serde_json::to_string(&trash_core::calendar::day_plan(
        calendar.as_ref(),
        routes.as_ref(),
        district,
        date.naive(),
    ))?)
}

#[wasm_bindgen]
pub struct LocationIndex(trash_core::boundaries::Boundaries);

#[wasm_bindgen]
impl LocationIndex {
    #[wasm_bindgen(constructor)]
    pub fn new(json: &str) -> Result<LocationIndex, JsError> {
        Ok(Self(serde_json::from_str(json)?))
    }

    pub fn lookup(
        &self,
        lat: f64,
        lon: f64,
        accuracy: f64,
        manual: bool,
    ) -> Result<String, JsError> {
        let result = self
            .0
            .resolve(trash_core::boundaries::Point { lat, lon }, accuracy, manual);
        Ok(serde_json::to_string(&result)?)
    }
}

/// Parsed agenda data is shared across the entire visible two-month calendar.
#[wasm_bindgen]
pub struct CalendarIndex {
    calendars: std::collections::BTreeMap<String, trash_core::calendar::Calendar>,
    routes: std::collections::BTreeMap<String, trash_core::calendar::DailyRoutes>,
}

#[wasm_bindgen]
impl CalendarIndex {
    #[wasm_bindgen(constructor)]
    pub fn new(calendars: &str, routes: &str) -> Result<CalendarIndex, JsError> {
        Ok(Self {
            calendars: serde_json::from_str(calendars)?,
            routes: serde_json::from_str(routes)?,
        })
    }

    pub fn day(
        &self,
        area: &str,
        with_routes: bool,
        district: &str,
        date: &str,
    ) -> Result<String, JsError> {
        let date = date
            .parse::<trash_core::rules::LocalDate>()
            .map_err(|error| JsError::new(&error))?;
        let routes = with_routes.then(|| self.routes.get(area)).flatten();
        Ok(serde_json::to_string(&trash_core::calendar::day_plan(
            self.calendars.get(area),
            routes,
            district,
            date.naive(),
        ))?)
    }
}
