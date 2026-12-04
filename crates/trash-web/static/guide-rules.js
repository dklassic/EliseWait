export function matchedItemTags(item, rule, choice) {
  if (!rule?.guide_choice || rule.listed) return [];
  return (choice?.match_tags || []).filter(tag => item.tags?.includes(tag));
}

// Each item refers back to the same source and wording as the municipal guide.
// Expand only the selected area, keeping the offline bundle compact.
export function municipalRules(guide, area, catalogRules = []) {
  const local = guide.sorting_guides[area.id];
  const choices = new Map([...guide.national_choices, ...local].map(c => [c.id, c]));
  const authored = guide.rules[area.id];
  const rules = [...(authored?.rule || [])];
  for (const row of catalogRules) rules.push({ ...row, catalog: true });
  for (const binding of guide.guide_bindings[area.id]) {
    const choice = choices.get(binding.choice);
    const action = choice.action_kind || (choice.action === "bulky" ? "booking" : "pickup");
    const template = {
      effective_from: choice.id.startsWith("national-") ? guide.national_verdicts_from : guide.guide_dates[area.id].verdicts_from,
      guide_choice: choice.id, district: choice.district, covers_subareas: true,
      stream: choice.stream, pickup_stream: choice.pickup_stream, instructions: choice.guidance, source_url: choice.source_url,
      action_kind: action, action_url: action === "pickup" ? area.tracker_url : choice.source_url,
      condition: choice.condition, condition_names: choice.condition_names,
    };
    for (const item of binding.otherwise || []) rules.push({ ...template, item,
      condition: "other-condition", condition_names: { en: "Other condition or material", "zh-Hant-TW": "其他狀況或材質" } });
    for (const item of binding.listed || []) rules.push({ ...template, item, listed: true });
    for (const item of binding.matched || []) rules.push({ ...template, item });
  }
  const file = { schema_version: 1, area: area.id, reviewed: guide.guide_dates[area.id].reviewed,
    covers_subareas: authored?.covers_subareas || false, rule: rules };
  return { file, choices };
}
