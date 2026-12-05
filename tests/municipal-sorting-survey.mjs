import init, {resolve_rules} from "/pkg/trash_web.js";
import * as guideRules from "/guide-rules.js";

const tiers = ["unavailable", "confirmation", "national", "material", "item"];
const placeholder = "Follow the local authority’s instructions for this item.";

function evidenceTier(row) {
  if (row.catalog_evidence || row.item_evidence || row.catalog || !row.guide_choice) return "item";
  if (row.guide_choice === "local-confirmation") return "confirmation";
  if (row.guide_choice.startsWith("national-")) return "national";
  return row.listed ? "item" : "material";
}

async function survey() {
  await init();
  const load = async path => (await fetch("/" + path)).json();
  const guide = await load("data/guide.json");
  const {items} = await load("data/search.json");
  const date = new URLSearchParams(location.hash.split("?")[1]).get("date");
  const choices = [...guide.national_choices, ...Object.values(guide.sorting_guides).flat()];
  const matchingTags = new Set(choices.filter(c => c.stream).flatMap(c => c.match_tags || []));
  const report = {date, revision: guide.revision, counts: {}, items: {}, areas: {}};
  const variants = guide.item_variants || {};
  const typeItems = new Set([...Object.keys(variants), ...Object.values(variants).flat()]);
  for (const item of items) {
    report.items[item.id] = {names: item.names, tags: item.tags,
      has_matching_tag: item.tags.some(tag => matchingTags.has(tag))};
  }
  for (const area of guide.areas) {
    const catalog = await load(area.item_catalog);
    if (catalog.area !== area.id) throw Error("Incorrect catalog for " + area.id);
    const {file} = guideRules.municipalRules(guide, area, catalog.evidence);
    const typeRows = new Map();
    const rules = Map.groupBy(file.rule, row => row.item);
    const pairs = report.areas[area.id] = {};
    const counts = report.counts[area.id] = Object.fromEntries(tiers.map(tier => [tier, 0]));
    const parentGroups = new Map();
    for (const row of catalog.evidence) {
      if (row.scope_source_item || (row.effective_from && row.effective_from > date) ||
          (row.effective_to && row.effective_to < date)) continue;
      for (const member of guide.item_members[row.item] || []) {
        if (!parentGroups.has(member)) parentGroups.set(member, new Set());
        parentGroups.get(member).add(row.item);
      }
    }
    for (const {id} of items) {
      const records = rules.get(id);
      const input = records ? JSON.stringify({...file, rule: records}) : "null";
      const rows = JSON.parse(resolve_rules(input, area.id, id, date));
      if (typeItems.has(id)) typeRows.set(id, rows);
      const branches = rows.map(row => {
        const source = row.catalog_evidence || row;
        return {evidence: evidenceTier(row), guide_choice: row.guide_choice,
          stream: row.stream, handoff: row.action_kind, pickup_stream: row.pickup_stream,
          condition: row.condition, district: row.district, village: row.village,
          source_url: source.source_url, source_name: source.source_name, scope_source_item: source.scope_source_item};
      });
      const tier = tiers.findLast(t => branches.some(branch => branch.evidence === t)) || "unavailable";
      const pair = pairs[id] = {tier, branches};
      counts[tier]++;
      if (tier === "confirmation" && parentGroups.has(id))
        pair.local_parent_groups = [...parentGroups.get(id)].sort();
      if (rows.some(row => row.guide_choice === "local-confirmation" && row.catalog_evidence &&
          ["en", "zh-Hant-TW"].some(lang => row.catalog_evidence.instructions[lang] !== row.instructions[lang])))
        pair.confirmation_above_local_text = true;
      if (rows.some(row => (row.catalog_evidence || row).source_language_note))
        pair.source_language_note = true;
      if (rows.some(row => row.instructions.en === placeholder))
        pair.english_placeholder = true;
    }
    for (const [id, targets] of Object.entries(variants)) {
      const choices = guideRules.availableItemVariants(targets, typeRows.get(id), target => typeRows.get(target));
      if (choices.length) pairs[id].available_type_choices = choices;
    }
  }
  return report;
}

try {
  await fetch("/__result", {method: "POST", body: JSON.stringify(await survey())});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error.stack || error)})});
}
