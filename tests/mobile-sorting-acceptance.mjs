import init, {Dictionary, resolve_rules} from "/pkg/trash_web.js";
import {municipalRules} from "/guide-rules.js";
import {pickupService} from "/item-days.js";
import {nearbyVisits} from "/home-nearby.js";

// Browser verdict selection as captured at b1c172b.
function pickupSchedule(rule) {
  const service = pickupService(rule);
  return service && JSON.stringify([service, rule.district || "", rule.village || "", [...(rule.days || [])].sort()]);
}

function catalogSource(row) {
  return row.catalog_evidence || (row.catalog ? row : undefined);
}

function exactCatalogPickup(item, candidates) {
  if (!candidates.some(row => row.condition?.startsWith("source-")) ||
      !candidates.every(row => !row.condition || catalogSource(row) && row.condition.startsWith("source-")))
    return;
  const [first] = candidates;
  const schedule = pickupSchedule(first);
  if (!schedule || !candidates.every(row => row.stream === first.stream && pickupSchedule(row) === schedule)) return;
  const exact = candidates.filter(row => catalogSource(row)?.source_name === item.names["zh-Hant-TW"]);
  if (exact.length === 1) return exact[0];
}

const read = async filename => (await fetch(filename)).json();
const timed = (times, run) => Array.from({length: times}, () => {
  const start = performance.now();
  run();
  return +(performance.now() - start).toFixed(2);
});
try {
  await init();
  const [index, guide] = await Promise.all([read("/data/search.json"), read("/data/guide.json")]);
  const cold = timed(5, () => { const dictionary = new Dictionary(JSON.stringify(index)); dictionary.free(); });
  const dictionary = new Dictionary(JSON.stringify(index));
  const date = "2026-12-04";
  const cases = [
    ["taipei", "筍殼"], ["new-taipei", "筍殼"], ["taipei", "寶特貧"],
    ["taipei", "ㄅㄠˇ ㄊㄜˋ ㄆㄧㄣˊ"], ["taipei", "pua̍t-á"], ["taipei", "朳仔"],
    ["taipei", "T恤"], ["taipei", "sofa"],
  ];
  const vectors = [];
  for (const [areaId, query] of cases) {
    const area = guide.areas.find(a => a.id === areaId);
    const hits = JSON.parse(dictionary.find(query, 5));
    if (!hits.length) throw Error(`Expected a hit for ${query}`);
    const id = hits[0].id;
    const {file} = municipalRules(guide, area, area.item_catalog ? (await read("/" + area.item_catalog)).evidence : [], id);
    const rows = JSON.parse(resolve_rules(JSON.stringify(file), areaId, id, date, "", "", ""));
    const preferred = exactCatalogPickup(index.items.find(item => item.id === id), rows);
    vectors.push({area: areaId, query, hits: hits.map(hit => ({id: hit.id, suggestion: hit.suggestion})),
      handoffs: (preferred ? [preferred] : rows).map(row => ({stream: row.stream, action: row.action_kind, condition: row.condition ?? null, source: row.source_url}))});
  }
  const area = guide.areas.find(area => area.id === "taipei");
  const snapshot = await read("/data/snapshots/" + area.schedule_source + ".json");
  const point = {lat: 25.044, lon: 121.517, area: area.id};
  const nearby = () => nearbyVisits(guide, [{area, kind: "stop", snapshot}], date, point, 400);
  const count = nearby().visits.length;
  const measurements = {revision: guide.revision, date, cold, exact: timed(20, () => dictionary.find("筍殼", 5)),
    phonetic: timed(20, () => dictionary.find("寶特貧", 5)), nearby: timed(20, nearby), count};
  await fetch("/__result", {method: "POST", body: JSON.stringify({fixture: {date, vectors}, measurements})});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error.stack ?? error)})});
}
