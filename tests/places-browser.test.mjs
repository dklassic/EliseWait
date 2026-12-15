import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("local collection, bin inventories and the offline dictionary work in the release", {timeout: 60000}, async t => {
    let offline = false;
    const intercept = (req, res, path) => {
        if (path === "/__go_offline" && req.method === "POST") {
            offline = true;
            res.end("offline");
            return true;
        }
        if (offline && req.method === "GET") {
            res.writeHead(503, {"Cache-Control": "no-store"}).end("network unavailable");
            return true;
        }
        if (path === "/index.html") {
            const {search} = new URL(req.url, "http://localhost");
            res.writeHead(307, {Location: "/" + search}).end();
            return true;
        }
        return false;
    };
    const report = await runBrowserAudit("places-acceptance.mjs",
        "#guide?area=taipei&lang=en&item=pet-bottle&date=2026-02-17", intercept);
    assert.ok(offline && report.offlineSearch);
    assert.ok(report.savedStop && report.cityBins > 0 && report.venueBins > 0);
    assert.ok(report.sharedDirectoryLinks);
    t.diagnostic(JSON.stringify(report));
});
