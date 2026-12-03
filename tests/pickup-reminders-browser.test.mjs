import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

function timetable(_req, res, path) {
    let body;
    if (path === "/api/reminders/key") body = {key:"AQ"};
    else if (path.startsWith("/data/snapshots/")) {
        const stop = {addr:"測試街", district:"信義區", route:"測試線", lat:25.033964, lon:121.564472};
        body = {records:path.endsWith("/taipei-stop-schedule.json") ? [
            {...stop, id:"morning", time:"00:07", days:{recycling:[4]}},
            {...stop, id:"today", time:"00:20", days:{garbage:[1,2], food:[2]}},
            {...stop, id:"evening", time:"20:30", days:{food:[4]}},
        ] : []};
    } else return false;
    res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify(body));
    return true;
}

for (const lang of ["zh-Hant-TW", "en"]) {
    test(`homepage pickup notification can be scheduled, updated and cancelled in ${lang}`, async () => {
        const report = await runBrowserAudit("pickup-reminders-acceptance.mjs", `#home?area=taipei&lang=${lang}`, timetable);
        assert.equal(report.changes, 3);
    });
}
