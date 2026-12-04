import init, {resolve_rules} from "/pkg/trash_web.js";
import {municipalRules} from "/guide-rules.js";

function sourceKey(row) {
  return JSON.stringify([row.scope_source_item, row.scope_digest, row.source_name, row.district,
    row.village, row.condition, row.effective_from, row.effective_to]);
}

function outcome(row) {
  const evidence = row.catalog_evidence || row;
  const badge = row.catalog_relation === "agreement" && (evidence.official_status || evidence.official_category)
    ? evidence : row;
  return {stream: row.stream, status: badge.official_status, category: badge.official_category,
    action: row.action_kind, pickup: row.pickup_stream, district: row.district, village: row.village,
    condition: row.condition, days: row.days, steps: row.steps};
}

async function snapshot() {
  await init();
  const date = new URLSearchParams(location.hash.split("?")[1]).get("date");
  const load = async path => (await fetch("/" + path)).json();
  const guide = await load("data/guide.json");
  const index = await load("data/search.json");
  const report = {date, individuals: index.items.length, queries: 0, areas: {}, unreachedActiveScopes: []};
  for (const area of guide.areas) {
    const catalog = await load(area.item_catalog);
    const {file} = municipalRules(guide, area, catalog.evidence);
    const rows = Map.groupBy(file.rule, row => row.item);
    const areaReport = {};
    for (const {id} of index.items) {
      const records = rows.get(id) || [];
      const input = records.length ? JSON.stringify({...file, rule: records}) : "null";
      const contexts = new Set(["[]"]);
      const active = new Map();
      for (const row of records) {
        if ((row.effective_from && date < row.effective_from) || (row.effective_to && date > row.effective_to)) continue;
        if (row.scope_source_item) active.set(sourceKey(row), row);
        if (row.district || row.village || row.condition) {
          contexts.add(JSON.stringify([row.district, row.village, row.condition]));
          if (row.district) contexts.add(JSON.stringify([row.district]));
          if (row.condition) contexts.add(JSON.stringify([null, null, row.condition]));
        }
      }
      const cases = [];
      const projected = new Set();
      const reached = new Set();
      const outcomes = new Set();
      for (const context of [...contexts].sort()) {
        const [district, village, condition] = JSON.parse(context);
        const result = JSON.parse(resolve_rules(input, area.id, id, date, district, village, condition));
        for (const row of result) {
          outcomes.add(JSON.stringify(outcome(row)));
          const source = row.catalog_evidence || row;
          if (source.scope_source_item) {
            projected.add(source.scope_source_item);
            reached.add(sourceKey(source));
            if (!source.instructions?.en || !source.instructions?.["zh-Hant-TW"] || !source.source_url)
              throw Error("Missing municipal instructions or citation for " + area.id + "/" + id);
          }
        }
        cases.push([context, result]);
        report.queries++;
      }
      const bytes = new TextEncoder().encode(JSON.stringify(cases));
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      areaReport[id] = {sha256: digest.toHex(), outcomes: [...outcomes].sort().map(text => JSON.parse(text))};
      if (projected.size) areaReport[id].sources = [...projected].sort();
      for (const [key, source] of active) {
        if (!reached.has(key)) report.unreachedActiveScopes.push({area: area.id, item: id,
          source: source.source_name, district: source.district, condition: source.condition});
      }
    }
    report.areas[area.id] = areaReport;
  }
  return report;
}

try {
  const report = await snapshot();
  await fetch("/__result", {method: "POST", body: JSON.stringify(report)});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error.stack || error)})});
}
