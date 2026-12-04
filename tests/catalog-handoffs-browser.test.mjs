import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

test("municipal item cards link to the service for each component and condition", async () => {
  await runBrowserAudit("catalog-handoffs-acceptance.mjs",
    "#guide?area=new-taipei&lang=zh-Hant-TW&date=2026-12-04&item=ceramic-shards");
});
