import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

test("New Taipei item cards link to the service for the item or component", async () => {
  await runBrowserAudit("catalog-handoffs-acceptance.mjs",
    "#guide?area=new-taipei&lang=zh-Hant-TW&date=2026-12-04&item=ceramic-shards");
});
