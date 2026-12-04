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
