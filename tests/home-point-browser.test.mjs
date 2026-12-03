import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

const latitude = 25.033964;
const longitude = 121.564472;
const degreesPerMetre = 180 / (Math.PI * 6371000);

test("next pickup countdown, expanded alternatives and full timetable filters and sorting", {timeout: 60000}, async t => {
    const zone = process.env.TZ;
    process.env.TZ = "UTC";
    t.after(() => {
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
    });
    const path = "/data/snapshots/taipei-stop-schedule.json";
    const snapshot = JSON.parse(await readFile("dist" + path, "utf8"));
    const visit = (id, time, metres, overrides = {}) => ({
        id, time, addr: "測試街 " + id, route: "測試線", route_id: "test-route", sequence: 1,
        lat: latitude + metres * degreesPerMetre, lon: longitude, district: "信義區",
        days: {garbage: [2], recycling: [], food: []}, ...overrides,
    });
    snapshot.records = [
        visit("a-farther-at-nine", "09:00", 100.46),
        visit("earliest", "00:05", 199.6),
        visit("still-open", "23:50", 30, {end_time: "24:10", days: {garbage: [1]}}),
        visit("inside-default", "08:15", 99.6),
        visit("previous-night", "24:11", 35, {end_time: "24:13", days: {garbage: [1]}}),
        visit("tomorrow", "24:17", 39, {end_time: "24:20"}),
        visit("past-radius", "08:00", 200.4),
        visit("wrong-day", "08:00", 7, {days: {garbage: [1]}}),
        visit("missing-location", "08:00", 0, {lat: null}),
        visit("z-nearer-at-nine", "09:00", 100.41),
        visit("latest", "20:30", 0),
        visit("overnight-window", "23:55", 250, {end_time: "24:15", days: {garbage: [1]}}),
        visit("current-minute", "00:15", 255),
        ...Array.from({length: 50}, (_, i) => visit("remote-past-" + i, "00:03", 1000 + i)),
    ];
    const report = await runBrowserAudit("home-point-acceptance.mjs", "#home?area=taipei&lang=en", (req, res, pathname) => {
        if (pathname !== path) {
            if (!pathname.startsWith("/data/snapshots/")) return false;
            res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({records:[]}));
            return true;
        }
        res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify(snapshot));
        return true;
    });
    assert.deepEqual(report.preview, ["latest", "inside-default", "z-nearer-at-nine", "a-farther-at-nine"]);
    assert.deepEqual(report.filtered, ["still-open", "previous-night", "latest"]);
    assert.ok(report.all.includes("past-radius"));
});
