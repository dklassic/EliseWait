// Record every individual item's resolved municipal guidance on a pinned civil date.
import {writeFile} from "node:fs/promises";
import {runBrowserAudit} from "../tests/browser-harness.mjs";

const [stage, date, output] = process.argv.slice(2);
if (!stage || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !output)
  throw Error("Usage: node scripts/audit-resolved-items.mjs STAGE YYYY-MM-DD OUTPUT_JSON");
const report = await runBrowserAudit("resolved-items-audit.mjs",
  "#guide?area=new-taipei&date=" + date, undefined, stage);
await writeFile(output, JSON.stringify(report) + "\n");
if (report.unreachedActiveScopes.length)
  throw Error(report.unreachedActiveScopes.length + " active municipal rules could not be reached. See " + output);
