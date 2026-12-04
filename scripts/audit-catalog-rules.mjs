import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { municipalRules } from "../crates/trash-web/static/guide-rules.js";

const [stage, output] = process.argv.slice(2);
if (!stage || !output) throw new Error("Usage: node scripts/audit-catalog-rules.mjs STAGE OUTPUT_JSON");
const load = path => JSON.parse(readFileSync(resolve(stage, path), "utf8"));
const guide = load("data/guide.json");
const report = { schema_version: 1, areas: {} };
for (const area of guide.areas) {
  const catalog = load(area.item_catalog);
  if (catalog.area !== area.id) throw new Error("Wrong catalog for " + area.id);
  if (!Array.isArray(catalog.evidence) || !catalog.evidence.length) {
    throw new Error("Missing published evidence for " + area.id);
  }
  if (!guide.tag_bindings?.[area.id]?.length) {
    throw new Error("Missing material-only comparison for " + area.id);
  }
  const { file } = municipalRules(guide, area, catalog.evidence);
  file.reviewed = [file.reviewed, catalog.reviewed].sort().at(-1);
  const result = spawnSync("cargo", ["run", "--quiet", "--locked", "-p", "trash-data", "--", "audit-catalog-rules"], {
    input: JSON.stringify(file), encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error(area.id + ": " + (result.stderr || result.error));
  report.areas[area.id] = JSON.parse(result.stdout);
}
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
