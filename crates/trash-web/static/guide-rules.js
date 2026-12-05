// Only offer choices when the broad item's answer is still unresolved.
// Resolve each target in the same municipality, locality and date as the card.
export function availableItemVariants(variants, records, resolveVariant) {
  if (!variants || records.length !== 1 || records[0].guide_choice !== "local-confirmation" ||
      records[0].catalog_evidence || records[0].item_evidence) return [];
  return variants.filter(id => resolveVariant(id).some(row =>
    row.guide_choice !== "local-confirmation" && (row.stream !== "check" ||
      row.action_kind !== "consult" || row.published_handoff || row.official_status === "不可回收")));
}

export function matchedItemTags(item, rule, choice) {
  if (!rule?.guide_choice || rule.listed) return [];
  return [...(choice?.match_tags || []).filter(tag => item.tags?.includes(tag)),
    ...(choice?.match_materials || []).filter(id => item.materials?.includes(id))];
}

// Each item refers back to the same source and wording as the municipal guide.
// Expand only the selected area, keeping the offline bundle compact.
export function municipalRules(guide, area, catalogRules = [], itemId) {
  const local = guide.sorting_guides[area.id];
  const help = area.guide_url || area.authority_url || area.tracker_url;
  const confirmation = {
    id: "local-confirmation", stream: "check", action_kind: "consult", source_url: help,
    label: { en: "Confirm with the municipality", "zh-Hant-TW": "向當地清潔隊確認" },
    guidance: { en: "Confirm the item's material and handoff with the local cleaning team.",
      "zh-Hant-TW": "請向當地清潔隊確認這項物品的材質分類與交付方式。" },
  };
  const choices = new Map([confirmation, ...guide.national_choices, ...local].map(c => [c.id, c]));
  const authored = guide.rules[area.id];
  const includesItem = id => !itemId || itemId === id;
  const rules = (authored?.rule || []).filter(row => includesItem(row.item));
  for (const row of catalogRules) if (includesItem(row.item)) rules.push({ ...row, catalog: true });
  function expand(binding, comparisonOnly) {
    const choice = choices.get(binding.choice);
    const action = choice.action_kind || (choice.action === "bulky" ? "booking" : "pickup");
    const template = {
      comparison_only: comparisonOnly,
      effective_from: choice.id.startsWith("national-") ? guide.national_verdicts_from : guide.guide_dates[area.id].verdicts_from,
      guide_choice: choice.id, district: choice.district, covers_subareas: true,
      stream: choice.stream, pickup_stream: choice.pickup_stream, instructions: choice.guidance, source_url: choice.source_url,
      action_kind: action, action_url: action === "pickup" ? area.tracker_url : choice.source_url,
      published_handoff: choice.published_handoff,
      condition: choice.condition, condition_names: choice.condition_names,
    };
    const rows = [];
    for (const item of binding.otherwise || []) if (includesItem(item)) rows.push({ ...template, item,
      condition: "other-condition", condition_names: { en: "Other condition or material", "zh-Hant-TW": "其他狀況或材質" } });
    for (const item of binding.listed || []) if (includesItem(item)) rows.push({ ...template, item, listed: true });
    for (const item of binding.matched || []) if (includesItem(item)) rows.push({ ...template, item });
    return rows;
  }
  for (const binding of guide.guide_bindings[area.id]) rules.push(...expand(binding, false));
  const named = new Set(rules.filter(row => !row.guide_choice || row.listed).map(row => row.item));
  for (const binding of guide.tag_bindings?.[area.id] || []) {
    for (const row of expand(binding, true)) if (named.has(row.item)) rules.push(row);
  }
  const file = { schema_version: 1, area: area.id, reviewed: guide.guide_dates[area.id].reviewed,
    covers_subareas: authored?.covers_subareas || false, rule: rules };
  return { file, choices };
}

// Each group contains one municipality's resolved branches for the item and date.
// A missing catalog leaves agreement unknown. Generic fallbacks cast no vote.
export function unanimousDisposal(groups) {
  let agreed, stream, officialStatus;
  let count = 0;
  for (const rows of groups) {
    if (!rows) return;
    const local = rows.filter(row => row.catalog || row.catalog_evidence || row.item_evidence ||
      (row.guide_choice !== "local-confirmation" && !row.guide_choice?.startsWith("national-")));
    if (!local.length) continue;
    for (const row of local) {
      if (row.stream === "check" || row.action_kind === "components") return;
      const status = row.catalog_evidence?.official_status || row.official_status;
      if (status && officialStatus && status !== officialStatus) return;
      if (status) officialStatus = status;
      const outcome = JSON.stringify([row.stream, row.action_kind, row.pickup_stream || row.stream,
        Boolean(row.restricts_pickup || row.catalog_evidence?.restricts_pickup)]);
      if (agreed && agreed !== outcome) return;
      agreed = outcome;
      stream = row.stream;
    }
    count++;
  }
  if (count >= 2) return { stream, count };
}
