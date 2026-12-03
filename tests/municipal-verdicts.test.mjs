import test from "node:test";
import { runBrowserAudit } from "./browser-harness.mjs";

test("every municipal item resolves through the offline rules engine", async t => {
  const report = await runBrowserAudit("municipal-verdicts-acceptance.mjs", "#guide?area=taipei");
  t.diagnostic(report.pairs + " municipality-item pairs");
});
