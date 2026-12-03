import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("first-visit location selection preserves the requested service and optional district", {timeout: 60000}, async () => {
    const result = await runBrowserAudit("location-acceptance.mjs", "#guide?query=PET&item=pet-bottle&lang=en");
    assert.equal(result.cities, 22);
    assert.equal(result.detectedDistrict, "信義區");
});
