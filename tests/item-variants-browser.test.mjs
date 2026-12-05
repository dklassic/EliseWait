import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("ambiguous items lead to a type with guidance for the selected locality and date", async () => {
  await runBrowserAudit("item-variants-acceptance.mjs", "#guide?area=changhua&date=2026-12-05");
});
