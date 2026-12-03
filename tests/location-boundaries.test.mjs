import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {districtsForArea, resolveHomePosition, resolvePosition} from "../crates/trash-web/static/location-boundaries.js";

const boundaries = JSON.parse(readFileSync(new URL("../crates/trash-web/static/location-boundaries.json", import.meta.url)));
const point = (lat, lon, accuracy = 5) => resolvePosition(boundaries, lat, lon, accuracy);

test("position lookup distinguishes cities from surrounding counties and recognizes offshore townships", () => {
    const places = [
        [25.033964, 121.564472, "taipei", "信義區"],
        [25.0138, 121.4644, "new-taipei", "板橋區"],
        [23.4791, 120.4415, "chiayi-city", "西區"],
        [23.4591, 120.3232, "chiayi-county", "太保市"],
        [24.4326, 118.3175, "kinmen", "金城鎮"],
        [26.15972, 119.95833, "lienchiang", "南竿鄉"],
        [23.5650, 119.5662, "penghu", "馬公市"],
    ];
    for (const [lat, lon, area, district] of places) {
        assert.deepEqual(point(lat, lon), {area, district}, district);
        assert.ok(districtsForArea(area)[district], "Missing manual choice for " + district);
    }
    assert.equal(Object.keys(districtsForArea("taipei")).length, 12);
    assert.equal(Object.keys(districtsForArea("hsinchu-city")).length, 3);
});

test("a water or out-of-region position cannot select the nearest municipality", () => {
    assert.equal(point(24.5, 120.0), null, "Taiwan Strait");
    assert.equal(point(35.6812, 139.7671), null, "Tokyo Station");
    assert.equal(point(NaN, 121.56), null);
});

test("a confirmed home pin on a border street can resolve even when a GPS fix is ambiguous", () => {
    // Published stop on Academia Road, Nangang, alongside the New Taipei boundary.
    assert.equal(point(25.04998, 121.61614), null);
    assert.deepEqual(resolveHomePosition(boundaries, 25.04998, 121.61614), {area: "taipei", district: "南港區"});
    assert.equal(resolveHomePosition(boundaries, 24.5, 120.0), null);
});

test("uncertain positions resolve only to the level supported by the accuracy radius", () => {
    assert.deepEqual(point(25.033964, 121.564472, 2000), {area: "taipei", district: ""});
    assert.equal(point(25.033964, 121.564472, 20000), null);
    // The NLSC supplementary layer and main layer overlap at Sanhe in Pingtung.
    assert.deepEqual(point(22.7019315, 120.61419997), {area: "pingtung", district: ""});
});
