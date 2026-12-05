// Reproduce the item-by-municipality evidence inventory from a built dist/.
import {writeFile} from "node:fs/promises";
import {runBrowserAudit} from "../tests/browser-harness.mjs";

const [date, output] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !output)
  throw Error("Usage: node scripts/survey-municipal-sorting.mjs YYYY-MM-DD OUTPUT_JSON");
const report = await runBrowserAudit("municipal-sorting-survey.mjs", "#guide?area=taipei&date=" + date);
await writeFile(output, JSON.stringify(report) + "\n");
console.table(report.counts);
