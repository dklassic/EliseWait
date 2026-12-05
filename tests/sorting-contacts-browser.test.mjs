import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("unresolved items show verified cleaning-team contacts for the selected district", async () => {
  await runBrowserAudit("sorting-contacts-acceptance.mjs", "#guide?area=changhua");
});
