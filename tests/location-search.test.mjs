import assert from "node:assert/strict";
import test from "node:test";
import { searchTaiwanPlaces } from "../crates/trash-web/static/location-search.js";

test("search sends the parts of a Taiwanese address and returns selectable Taiwan points", async t => {
    const address = {
        type: "Feature",
        geometry: {type: "Point", coordinates: [121.5645, 25.0339]},
        properties: {name: "台北101", street: "信義路五段", housenumber: "7", district: "信義區", city: "臺北市", countrycode: "tw"},
    };
    const fetch = t.mock.method(globalThis, "fetch", () => Response.json({features: [
        address,
        {...address, geometry: {type: "Point", coordinates: [null, null]}},
        {...address, properties: {...address.properties, countrycode: "CN"}},
    ]}));
    const matches = await searchTaiwanPlaces("台北市信義區信義路五段７號", null);
    const url = new URL(fetch.mock.calls[0].arguments[0]);
    assert.equal(url.searchParams.get("q"), "台北市 信義區 信義路五段 7");
    assert.equal(url.searchParams.get("countrycode").toUpperCase(), "TW");
    assert.equal(matches.length, 1);
    for (const detail of ["台北101", "信義路五段7號", "信義區", "臺北市"]) {
        assert.ok(matches[0].label.includes(detail), `building result is missing ${detail}`);
    }
    assert.deepEqual([matches[0].lat, matches[0].lon], [25.0339, 121.5645]);
});
