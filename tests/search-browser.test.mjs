import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the built bilingual guide resolves the complete search acceptance set", {timeout: 60000}, async t => {
    const readings = await readFile(new URL("../data/search/regional-characters.tsv", import.meta.url));
    const report = await runBrowserAudit("search-acceptance.mjs", "#guide?area=taipei&lang=zh-Hant-TW&date=2026-12-03", (_req, res, path) => {
        if (path !== "/__regional-test-readings") return false;
        res.end(readings);
        return true;
    });
    t.diagnostic(JSON.stringify(report.regional));
    for (const row of report.locales) t.diagnostic(JSON.stringify(row));
    assert.deepEqual(report.locales.map(r => r.language), ["zh-Hant-TW", "en"]);
});

test("the built bilingual guide shows pickup schedules after selecting an item", async () => {
    await runBrowserAudit("search-acceptance.mjs", "#guide?area=taipei&lang=en&audit=pickup-days");
});
