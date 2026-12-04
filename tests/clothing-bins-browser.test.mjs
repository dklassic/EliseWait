import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {runBrowserAudit} from "./browser-harness.mjs";

test("residents can search clothing bins and find the nearest mapped placement", {timeout: 60000}, async t => {
    const report = await runBrowserAudit("clothing-bins-acceptance.mjs", "#guide?area=taipei&lang=en");
    assert.ok(report.listed >= report.mapped && report.mapped > 0);
    assert.equal(report.localDirectories, 22);
    t.diagnostic(JSON.stringify(report));
});

test("withdrawn and address-only municipal inventories keep their available actions", {timeout: 60000}, async () => {
    const guide = JSON.parse(await readFile("dist/data/guide.json", "utf8"));
    for (const id of ["keelung", "kinmen"]) delete guide.areas.find(a => a.id === id).clothing_bins_source;
    const addressPath = "/data/snapshots/taitung-clothing-bins.json";
    const addressOnly = JSON.parse(await readFile("dist" + addressPath, "utf8"));
    for (const row of addressOnly.records) row.lat = row.lon = null;
    const report = await runBrowserAudit("clothing-bins-acceptance.mjs", "#guide?area=taipei&lang=en",
        (_req, res, path) => {
            if (path !== "/data/guide.json" && path !== addressPath) return false;
            res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(path === addressPath ? addressOnly : guide));
            return true;
        });
    assert.equal(report.localDirectories, 20);
});
