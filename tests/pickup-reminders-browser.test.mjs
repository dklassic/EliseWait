import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("homepage pickup notification can be scheduled, updated and cancelled", async () => {
    const report = await runBrowserAudit("pickup-reminders-acceptance.mjs", "#home?area=taipei&lang=en", (_req, res, path) => {
        let body;
        if (path === "/api/reminders/key") body = {key:"AQ"};
        else if (path.startsWith("/data/snapshots/")) body = {records:path.endsWith("/taipei-stop-schedule.json") ? [{
            id:"latest", time:"20:30", addr:"測試街 latest", district:"信義區", route:"測試線",
            lat:25.033964, lon:121.564472, days:{garbage:[2], recycling:[4]},
        }] : []};
        else return false;
        res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify(body));
        return true;
    });
    assert.equal(report.changes, 3);
});
