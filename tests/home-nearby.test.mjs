import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import { state, zh } from "../crates/trash-web/static/common.js";
import { eligible, relativeWindow } from "../crates/trash-web/static/stop-schedules.js";
import { nearbySources, nearbyVisits, scheduledVisitAddress, selectUpcoming } from "../crates/trash-web/static/home-nearby.js";

const city = {id: "local", schedule_source: "stops"};
const home = {lat: 25.04, lon: 121.52};
const north = m => home.lat + m / 6371000 * 180 / Math.PI;
const date = "2026-12-08"; // Tuesday in Taiwan
const feed = (rows, kind = "stop", area = city) => ({kind, area, snapshot: {records: rows}});
const row = (id, m, time, extra = {}) => ({
  id, addr: id, time, days: {garbage: [2]}, lat: north(m), lon: home.lon, ...extra,
});

test("the initial 50 m and custom radii include the exact edge and use unrounded distances", () => {
  const rows = [row("edge", 50, "08:00"), row("over", 50.001, "08:00"),
    row("custom-edge", 237, "08:00"), row("outside", 237.001, "08:00"),
    row("later", .5, "09:00"), row("nearer", 40.1, "08:00"), row("further", 40.2, "08:00"),
    row("same", 0, "08:00"), row("blank", 0, "08:00", {lat: null}),
    row("bin", 0, "08:00", {kind: "city_bin"}), row("off", 0, "08:00", {days: {garbage: [1]}})];
  const {visits} = nearbyVisits({}, [feed(rows)], date, home);
  assert.deepEqual(visits.map(v => v.row.id), ["same", "nearer", "further", "edge", "later"]);
  assert.deepEqual(nearbyVisits({}, [feed(rows)], date, home, 237).visits.map(v => v.row.id),
    ["same", "nearer", "further", "edge", "over", "custom-edge", "later"]);
  assert.deepEqual(nearbyVisits({}, [feed(rows)], date, home, 30).visits.map(v => v.row.id),
    ["same", "later"]);
});

test("relative windows honor service midnight, window endpoints, source type and language", t => {
  const lang = state.lang;
  t.after(() => { state.lang = lang; });
  state.lang = "en";
  assert.equal(relativeWindow("16:05", "16:08", 16 * 60), "in 5–8 min");
  assert.equal(relativeWindow("16:05", "16:08", 16 * 60 + 8), "Within the scheduled window");
  assert.equal(relativeWindow("16:05", "16:08", 16 * 60 + 8, true), "Within the estimated window");
  assert.equal(relativeWindow("16:05", "16:08", 16 * 60 + 9), "");
  assert.equal(relativeWindow("23:59", "24:04", 1442), "Within the scheduled window");
  assert.equal(relativeWindow("24:01", undefined, 1439), "in 2 min");
  assert.equal(relativeWindow("00:00", "01:00", -1), "");
  assert.equal(relativeWindow("23:59", "00:04", 1438), "");
  assert.equal(relativeWindow("n/a", "", 10), "");
  state.lang = zh;
  assert.equal(relativeWindow("16:05", "16:08", 16 * 60), "約 5～8 分鐘後");
});

test("the countdown rolls over and outer rings fill only vacant spots", () => {
  const rows = [row("ended", 10, "07:00"), row("active", 20, "07:59", {end_time:"08:02"}),
    row("early-far", 130, "08:01"), row("mid", 80, "08:02"), row("further-in-ring", 175, "08:00"), row("close", 35, "08:05"),
    row("repeat", 35, "08:06"), row("too-far", 300, "08:00")];
  const {visits} = nearbyVisits({}, [feed(rows)], date, home, Infinity);
  const preview = selectUpcoming(visits, 480);
  assert.equal(preview.next.row.id, "active");
  assert.deepEqual(preview.others.map(v => v.row.id), ["close", "mid", "early-far"]);
  assert.equal(preview.radius, 200);
  assert.equal(selectUpcoming(visits, 483).next.row.id, "close");
  assert.deepEqual(selectUpcoming(visits, 500).others, []);
});

test("the overview shows up to three distinct alternatives for a local or remote featured stop", () => {
  const preview = distances => {
    const rows = distances.map((m, i) => row(String(i), m, "09:00"));
    return selectUpcoming(nearbyVisits({}, [feed(rows)], date, home, Infinity).visits, 480);
  };
  const local = preview([0, 10, 20, 30, 50, 50, 51]);
  assert.deepEqual(local.others.map(v => v.row.id), ["1", "2", "3"]);
  assert.equal(local.radius, 50);
  const remote = preview([60, 75, 100, 201, 205]);
  assert.equal(remote.next.row.id, "0");
  assert.deepEqual(remote.others.map(v => v.row.id), ["1", "2", "3"]);
  assert.equal(remote.radius, 400);
  assert.equal(preview([60, 75]).others.length, 1);
});

test("a favorite takes priority over an earlier visit to the same site, with ordinary stops filling in their usual order", () => {
  const rows = [row("past-favorite", 1, "07:59"), row("same-site", 15, "08:01"),
    row("favorite", 15, "09:15"), row("first-local", 40, "08:00"),
    row("nearest", 10, "09:05"), row("next-nearest", 20, "08:45"), row("extra", 30, "08:25")];
  const {visits} = nearbyVisits({}, [feed(rows)], date, home, Infinity);
  for (const v of visits) v.saved = v.row.id === "favorite" || v.row.id === "past-favorite";
  const {next, others} = selectUpcoming(visits, 480);
  assert.equal(next.row.id, "favorite");
  assert.deepEqual(others.map(v => v.row.id), ["first-local", "nearest", "next-nearest"]);
});

test("up to four distinct favorite sites appear by earliest saved pickup, breaking ties by distance", () => {
  const rows = [row("ordinary", 0, "08:00"), row("first-run", 130, "08:01"),
    row("later-run-at-first-site", 130, "08:02"), row("next-site", 45, "08:04"),
    row("tied-nearer", 15, "08:30"), row("tied-farther", 65, "08:30"), row("last", 5, "09:00")];
  const {visits} = nearbyVisits({}, [feed(rows)], date, home, Infinity);
  for (const v of visits) v.saved = v.row.id !== "ordinary";
  const {next, others} = selectUpcoming(visits, 480);
  assert.equal(next.row.id, "first-run");
  assert.deepEqual(others.map(v => v.row.id), ["next-site", "tied-nearer", "tied-farther"]);
});

test("carry-over periods are clipped to the civil day and follow the previous service day's flags and notices", () => {
  const monday = {days: {garbage: [1]}};
  const rows = [row("cross", 0, "23:50", {...monday, end_time: "24:10"}),
    row("late", 0, "24:11", {...monday, end_time: "24:13"}), row("tomorrow", 0, "24:17"),
    row("tonight", 0, "23:50", {end_time: "24:10"})];
  const periods = guide => nearbyVisits(guide, [feed(rows)], date, home).visits.map(v => [v.row.id, v.time, v.end]);
  assert.deepEqual(periods({}), [["cross", "00:00", "00:10"], ["late", "00:11", "00:13"], ["tonight", "23:50", "24:00"]]);
  assert.deepEqual(nearbyVisits({}, [feed(rows)], date, home).visits.map(v => v.serviceDate),
    ["2026-12-07", "2026-12-07", "2026-12-08"]);
  const cancelMonday = {calendars: {local: {exception: [{dates: ["2026-12-07"], source_url: "https://example.tw/holiday"}]}}};
  assert.deepEqual(periods(cancelMonday), [["tonight", "23:50", "24:00"]]);
});

test("address-only saved stops and citywide timetable entries stay distinct from nearby coordinates", () => {
  const stops = [row("first address", 20, "09:00", {lat: null, lon: null}),
    row("second address", 25, "09:05", {lat: null, lon: null})];
  const savedStops = new Map([[city.id, new Set([stops[1].id])]]);
  const addresses = nearbyVisits({}, [feed(stops)], date, null, Infinity, {homeAreaId: city.id});
  assert.equal(selectUpcoming(addresses.visits, 480).others.length, 1);
  const withPin = nearbyVisits({}, [feed(stops)], date, home, Infinity, {homeAreaId: city.id, savedStops});
  assert.deepEqual(withPin.visits.map(v => v.row.id), ["second address"]);
  assert.equal(withPin.visits[0].meters, Infinity);
});

test("a published correction takes effect on its publication date, with district-specific exceptions", () => {
  const revised = {days: {recycling: [2]}, days_correction: {
    recycling: {original_days: [1], published: "2026-12-09", source_url: "https://example.tw/revision"}},
    district: "北區"};
  const rows = [row("corrected", 2, "16:00", revised), row("holiday", 1, "08:00", {district: "南區"})];
  const guide = {calendars: {local: {district: [{name: "南區", exception: [{dates: ["2026-12-15"], source_url: "https://example.tw/holiday"}]}]}}};
  const before = nearbyVisits(guide, [feed(rows)], date, home);
  const after = nearbyVisits(guide, [feed(rows)], "2026-12-15", home);
  assert.deepEqual(before.visits.map(v => v.row.id), ["holiday"]);
  assert.deepEqual(after.visits.map(v => v.streams), [["recycling"]]);
  assert.ok(after.notices.has("https://example.tw/holiday"));
  assert.ok(after.evidence.has("https://example.tw/revision"));
});

test("a border point admits the neighbouring snapshot without fetching distant cities or bin feeds", () => {
  const neighbour = {id: "adjacent", schedule_source: "other", bins_source: "bins"};
  const far = {id: "far", schedule_source: "distant"};
  const guide = {areas: [city, neighbour, far], nearby_bounds: {
    other: [[north(195), home.lon, 26, 123]], distant: [[22, 120, 24, 121], [26, 121, 28, 124]],
  }};
  assert.deepEqual(nearbySources(guide, city, home).map(s => s.id), ["stops"]);
  assert.deepEqual(nearbySources(guide, city, home, 200).map(s => s.id), ["stops", "other"]);
  const {visits} = nearbyVisits(guide, [feed([row("neighbor", 195, "08:00")], "stop", neighbour)], date, home, 200);
  assert.equal(visits[0].area, neighbour);
});

test("an unlimited home search loads distant local feeds and only the saved feed beyond the municipal limit", () => {
  const neighbour = {id: "adjacent", schedule_source: "border"};
  const far = {id: "far", schedule_source: "distant", facilities_source: "distant-facilities"};
  const box = metres => [[north(metres), home.lon, 26, 123]];
  const guide = {areas: [city, neighbour, far], nearby_bounds: {
    stops: box(1000), border: box(400), distant: box(400.001), "distant-facilities": box(400.001),
  }};
  const sources = saved => nearbySources(guide, city, home, Infinity, saved).map(source => source.id);
  assert.deepEqual(sources(), ["stops", "border"]);
  assert.deepEqual(sources(new Map([[far.id, new Set(["favorite"])]])), ["stops", "border", "distant"]);
});

test("foreign stops and timed facilities use a 400 m limit while local and saved stops can be farther away", () => {
  const neighbour = {id: "adjacent"};
  const facility = (id, metres) => row(id, metres, "09:00", {kind: "timed_facility", operator: "Depot"});
  const guide = {calendars: {adjacent: {facility_hours: {effective_from: "2026-01-01", rule: [
    {operators: ["Depot"], streams: ["garbage"], period: [{days: [2], windows: ["09:00–10:00"]}]},
  ]}}}};
  const feeds = [
    feed([row("local", 2000, "08:00")]),
    feed([row("border", 400, "08:00"), row("just-over", 400.001, "08:00"), row("favorite", 2000, "08:00")], "stop", neighbour),
    feed([facility("border-depot", 400), facility("distant-depot", 400.001)], "facility", neighbour),
  ];
  const scope = {homeAreaId: city.id, savedStops: new Map([
    [city.id, new Set(["just-over"])], [neighbour.id, new Set(["favorite"])],
  ])};
  const visits = (point, radius) => nearbyVisits(guide, feeds, date, point, radius, scope).visits.map(v => v.row.id).sort();
  assert.deepEqual(visits(home, Infinity), ["border", "border-depot", "favorite", "local"]);
  assert.deepEqual(visits(home, 50), ["favorite"]);
  assert.deepEqual(visits(null, Infinity), ["favorite", "local"]);
});

function calendarFor(id) {
  const path = new URL("../data/calendars/" + id + ".toml", import.meta.url);
  return JSON.parse(execFileSync("python3", ["-c",
    "import sys,tomllib,json;print(json.dumps(tomllib.load(open(sys.argv[1],'rb'))))", path.pathname]));
}

test("Taipei street annotations constrain service and unreviewed monthly conditions do not inherit citywide days", () => {
  const calendar = calendarFor("taipei");
  const stops = JSON.parse(readFileSync(new URL("../data/snapshots/taipei-stop-schedule.json", import.meta.url))).records;
  const byStreet = name => stops.find(r => r.addr.includes(name));
  const monday = "2026-12-07", tuesday = "2026-12-08";
  const antai = byStreet("安泰街174號"), chengda = byStreet("政大二街166號");
  assert.equal(eligible(antai, monday, "", [], calendar), true);
  assert.equal(eligible(antai, tuesday, "", [], calendar), false);
  assert.equal(eligible(chengda, monday, "", [], calendar), true);
  assert.equal(eligible(chengda, tuesday, "", [], calendar), false);
  const reported = byStreet("東昇路38之16號");
  const query = (stop, date) => nearbyVisits({calendars: {local: calendar}}, [feed([stop])], date, stop);
  assert.deepEqual(query(reported, tuesday).visits.map(v => v.streams), [[]]);
  assert.deepEqual(query(reported, monday).visits, []);
  const unreviewed = query({...antai, addr: "測試街（每月第二個星期一收運）"}, monday);
  assert.deepEqual(unreviewed.visits, []);
  assert.ok(unreviewed.uncertain);
  assert.equal(eligible({...antai, addr: "廣場（八月桂花香）"}, monday, "", [], calendar), true);
});

test("dated extra Keelung calls confirm visits without inventing accepted materials", () => {
  const cal = calendarFor("keelung");
  const snapshot = JSON.parse(readFileSync(new URL("../data/snapshots/keelung-stop-schedule.json", import.meta.url)));
  const extra = snapshot.records.find(r => r.addr === "大成街59號(星期一加收)");
  const restricted = snapshot.records.find(r => r.addr.includes("基金二路3巷41號"));
  assert.equal(eligible(extra, "2026-12-07", "", [], cal, ["recycling"]), true);
  assert.equal(eligible(extra, "2026-12-07", "general", [], cal, ["recycling"]), false);
  assert.equal(eligible(extra, "2026-12-08", "", [], cal, ["recycling"]), false);
  assert.equal(eligible(restricted, "2026-12-08", "recycling", [], cal), false);
  assert.equal(eligible(restricted, "2026-12-10", "recycling", [], cal), true);
});

test("Tainan restricts broad stream flags to the address's days and suppresses ambiguous locations", () => {
  const cal = calendarFor("tainan");
  const snapshot = JSON.parse(readFileSync(new URL("../data/snapshots/tainan-stop-schedule.json", import.meta.url)));
  const weekdayStop = snapshot.records.find(r => r.addr.includes("臨安路二段250號"));
  const twoSites = snapshot.records.find(r => r.addr.includes("大智路309號(週一、六)"));
  assert.equal(eligible(weekdayStop, "2026-12-08", "", [], cal), false);
  assert.equal(eligible(weekdayStop, "2026-12-09", "general", [], cal), true);
  assert.equal(eligible(twoSites, "2026-12-08", "", [], cal), false);
});

test("Taipei's reviewed facilities retain split windows, weekday changes and material restrictions on a street collection day off", () => {
  const calendar = calendarFor("taipei");
  const snapshot = JSON.parse(readFileSync(new URL("../data/snapshots/taipei-timed-facilities.json", import.meta.url), "utf8"));
  const guide = {calendars: {local: calendar}};
  const site = name => snapshot.records.find(r => r.operator === name);
  const visit = (row, date) => nearbyVisits(guide, [feed([row], "facility")], date, row);
  for (const row of snapshot.records) {
    const result = visit(row, date);
    assert.equal(result.uncertain, false, row.operator);
    assert.ok(result.visits.length || row.operator === "松山", row.operator);
  }
  const sunday = "2026-12-06";
  assert.deepEqual(visit(site("天母"), sunday).visits.map(v => [v.time, v.end]),
    [["07:00", "10:00"], ["14:00", "17:00"], ["20:00", "22:00"]]);
  const {lat, lon, ...addressOnly} = site("天母");
  const addressFeed = [feed([addressOnly], "facility")];
  assert.deepEqual(nearbyVisits(guide, addressFeed, sunday, null, 50, {homeAreaId: city.id}).visits.map(v => v.time),
    ["07:00", "14:00", "20:00"]);
  assert.deepEqual(nearbyVisits(guide, addressFeed, sunday, {lat, lon, area: city.id}).visits, []);
  const opening = Date.parse(sunday + "T07:00:00+08:00") / 1000;
  assert.equal(scheduledVisitAddress(guide, city.id, "facility", addressOnly, opening), addressOnly.addr);
  assert.equal(scheduledVisitAddress(guide, city.id, "facility", addressOnly, opening + 60), null);
  assert.equal(scheduledVisitAddress(guide, city.id, "facility", addressOnly, opening + 0.5), null);
  assert.equal(visit(site("景美"), sunday).visits[0].end, "15:00");
  assert.equal(visit(site("景美"), date).visits[0].end, "22:00");
  assert.deepEqual(visit(site("景美"), date).visits[0].streams, ["garbage", "recycling"]);
  assert.equal(visit(site("松山"), sunday).visits.length, 1);
  assert.equal(visit(site("石牌"), sunday).visits.length, 0);
  assert.equal(visit(site("松山"), "2026-10-23").visits.length, 0);
  assert.equal(visit({...site("天母"), note: "changed"}, date).uncertain, true);
});
