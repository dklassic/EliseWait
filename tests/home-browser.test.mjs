import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the front page shows Taiwan's collection day and links to local services", {timeout: 60000}, async t => {
    // The browser starts on the previous UTC date for every midnight-boundary fixture.
    const previousTimeZone = process.env.TZ;
    process.env.TZ = "UTC";
    try {
        const result = await runBrowserAudit("home-acceptance.mjs", "");
        assert.deepEqual(result.languages, ["en", "zh-Hant-TW"]);
        t.diagnostic(JSON.stringify(result));
    } finally {
        if (previousTimeZone === undefined) delete process.env.TZ;
        else process.env.TZ = previousTimeZone;
    }
});
