import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { calendarMonths, calendarRange, dayPlan, selectedDate } from "../crates/trash-web/static/collection-days.js";
import { today, weekday } from "../crates/trash-web/static/common.js";
import { eligible } from "../crates/trash-web/static/places.js";
import { trackerPickupTime } from "../crates/trash-web/static/stop-schedules.js";

function loadCalendar(area) {
  const file = new URL("../data/calendars/" + area + ".toml", import.meta.url);
  return JSON.parse(execFileSync("python3", ["-c",
    "import json,sys,tomllib; print(json.dumps(tomllib.load(open(sys.argv[1], 'rb'))))",
    decodeURIComponent(file.pathname)], {encoding: "utf8"}));
}

test("two calendar months clamp the anniversary and exclude its day", () => {
  for (const [start, end, count] of [
    ["2026-12-03", "2027-02-03", 62],
    ["2026-12-31", "2027-02-28", 59],
    ["2023-12-31", "2024-02-29", 60],
    ["2024-01-31", "2024-03-31", 60],
    ["2027-02-01", "2027-04-01", 59],
  ]) {
    const range = calendarRange(start);
    assert.equal(range.end, end);
    const months = calendarMonths(range);
    const dates = months.flatMap(month => month.dates);
    assert.equal(dates.length, count);
    assert.equal(new Set(dates).size, count);
    assert.equal(dates[0], start);
    assert.ok(dates.at(-1) < end);
    assert.ok(months.every(month => month.dates.every(date => date.startsWith(month.month))));
  }
});

test("deep links select valid in-window dates and recover from invalid or expired dates", () => {
  const range = calendarRange("2027-01-31");
  for (const invalid of ["2027-01-30", "2027-03-31", "2027-02-29", "2027-02-30", "no date", undefined]) {
    assert.equal(selectedDate(invalid, range), range.start);
  }
  assert.equal(selectedDate("2027-03-30", range), "2027-03-30");
});

test("the Taiwan civil date rolls over at 16:00 UTC", t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.parse("2026-12-31T15:59:59.999Z")});
  assert.equal(today(), "2026-12-31");
  t.mock.timers.tick(1);
  assert.equal(today(), "2027-01-01");
  assert.equal(weekday(today()), 5);
});

test("tracker reminders use the Taiwan service date for after-midnight pickups", () => {
  assert.equal(trackerPickupTime("2026-12-31", "23:55"), Date.parse("2026-12-31T15:55Z"));
  assert.equal(trackerPickupTime("2026-12-31", "24:11"), Date.parse("2026-12-31T16:11Z"));
  assert.equal(trackerPickupTime("2027-01-01", "00:11"), Date.parse("2026-12-31T16:11Z"));
  assert.ok(Number.isNaN(trackerPickupTime("2026-12-31", "")));
});

const groups = [{ name: {en: "Paper"}, days: [1, 5], source_url: "recycling" }];
const note = {en: "Holiday service", "zh-Hant-TW": "假日收運"};
const calendar = {weekdays: [1, 5], streams: ["garbage", "recycling"], source_url: "city",
  recycling_group: groups, exception: [
    {dates: ["2026-12-07"], status: "suspended", note, source_url: "suspension"},
    {dates: ["2026-12-13"], status: "special", note, source_url: "holiday"},
  ]};
const routes = {source_url: "routes", weekdays: [["garbage"], [], [], [], [], [], ["food"]],
  districts: {A: [["garbage"], [], [], [], [], [], []], B: [[], [], [], [], [], [], ["food"]]}};

test("regular days expose only that weekday’s published streams and material groups", () => {
  const friday = dayPlan(calendar, undefined, "", "2026-12-11");
  assert.deepEqual(friday, {status: "scheduled", source: "city", streams: calendar.streams, groups});
  assert.equal(dayPlan(calendar, undefined, "", "2026-12-12").status, "off");
  assert.deepEqual(dayPlan(calendar, undefined, "", "2026-12-12").groups, []);
  assert.deepEqual(dayPlan({...calendar, streams: ["garbage"]}, undefined, "", "2026-12-11").groups, []);
});

test("a dated notice overrides a regular day, off day and district stop records", () => {
  for (const [date, status, source] of [
    ["2026-12-07", "suspended", "suspension"],
    ["2026-12-13", "special", "holiday"],
  ]) {
    assert.deepEqual(dayPlan(calendar, routes, "", date), {status, note, source, streams: [], groups: []});
    assert.deepEqual(dayPlan(calendar, undefined, "", date), {status, note, source, streams: [], groups: []});
  }
});

test("district and city stop unions preserve absence, published off days and partial service", () => {
  assert.deepEqual(dayPlan(undefined, routes, "B", "2026-12-13"), {
    status: "scheduled", streams: ["food"], source: "routes", routeBased: true, groups: [],
  });
  assert.equal(dayPlan(undefined, routes, "A", "2026-12-13").status, "off");
  assert.deepEqual(dayPlan(undefined, routes, "", "2026-12-13").streams, ["food"]);
  for (const district of ["unpublished", "__proto__", "toString"]) {
    assert.equal(dayPlan(undefined, routes, district, "2026-12-13").status, "unknown");
  }
  assert.deepEqual(dayPlan(undefined, undefined, "", "2026-12-13"), {status: "unknown", streams: [], groups: []});
});

test("Hsinchu City's Sunday fixed points, weekday routes and holiday overrides retain their scope", () => {
  const cal = loadCalendar("hsinchu-city");
  const sunday = dayPlan(cal, undefined, "", "2026-12-06");
  assert.deepEqual(sunday.streams, ["garbage", "food"]);
  assert.equal(sunday.routeBased, true);
  assert.match(sunday.scope.en, /designated stops/);
  assert.match(sunday.source, /hwms.moenv.gov.tw/);
  const monday = dayPlan(cal, undefined, "", "2026-12-07");
  assert.deepEqual(monday.streams, ["garbage", "food", "recycling"]);
  assert.match(monday.scope.en, /vary by stop/);
  assert.equal(dayPlan(cal, undefined, "", "2026-12-09").status, "off");
  assert.equal(dayPlan(cal, undefined, "", "2026-02-15").status, "special");
  assert.deepEqual(dayPlan(cal, undefined, "", "2026-02-17").streams, []);
  assert.equal(eligible({}, "2026-12-07", "recycling", [], cal), false);
  assert.equal(eligible({days: {food: [7]}}, "2026-12-06", "food", [], cal), true);
});

test("Taoyuan and Fuxing recycling follows each district's routes", () => {
  const cal = loadCalendar("taoyuan");
  const week = ["07", "08", "09", "10", "11", "12", "13"];
  const days = town => week.filter(date => dayPlan(cal, undefined, town, "2026-12-" + date).streams.includes("recycling"));
  assert.deepEqual(days("桃園區"), ["07", "08", "10", "11", "12"]);
  assert.deepEqual(days("復興區"), ["07", "08", "09", "10", "11"]);
  const wednesday = dayPlan(cal, undefined, "復興區", "2026-12-09");
  assert.equal(wednesday.routeBased, true);
  assert.match(wednesday.scope.en, /Baling/);
});

test("township holidays override partial stop data and ordinary recycling groups survive it", () => {
  const cal = loadCalendar("yilan");
  // The feed does not identify a stream for every stop. The EPB timetable supplies the missing detail.
  const week = Array.from({length: 7}, () => []);
  const routes = {source_url: "stops", known_streams: [], weekdays: week, districts: {"宜蘭市": week, "頭城鎮": week}};
  const monday = dayPlan(cal, routes, "頭城鎮", "2026-12-07");
  assert.ok(monday.streams.includes("recycling"));
  assert.ok(monday.groups.some(group => group.name.en.includes("glass bottles")));
  const city = dayPlan(cal, routes, "宜蘭市", "2026-02-20");
  const township = dayPlan(cal, routes, "頭城鎮", "2026-02-20");
  assert.equal(city.status, "special");
  assert.match(city.note.en, /Hemu Road/);
  assert.equal(township.status, "suspended");
  assert.deepEqual(township.streams, []);
  assert.equal(dayPlan(cal, routes, "", "2026-02-20").status, "special");
});

test("island schedules distinguish unverified days, absent streams and date-limited service", () => {
  const matsu = loadCalendar("lienchiang");
  for (const date of ["2026-12-11", "2026-12-13"]) {
    const plan = dayPlan(matsu, undefined, "莒光鄉", date);
    assert.equal(plan.status, "unknown");
    assert.deepEqual(plan.streams, []);
    assert.match(plan.scope.en, /Friday.*Sunday/);
  }
  const exchanges = dayPlan(matsu, undefined, "南竿鄉", "2026-12-10");
  assert.equal(exchanges.status, "scheduled");
  assert.deepEqual(exchanges.streams, ["garbage", "food"]);
  assert.equal(exchanges.events.length, 2);
  assert.ok(exchanges.events.every(event => event.district === "南竿鄉" && event.source_url.endsWith("/246598")));
  assert.equal(dayPlan(matsu, undefined, "莒光鄉", "2026-12-10").events, undefined);
  assert.deepEqual(dayPlan(loadCalendar("kinmen"), undefined, "烏坵鄉", "2026-12-09").streams, ["garbage", "recycling"]);
  const penghu = loadCalendar("penghu");
  assert.equal(dayPlan(penghu, undefined, "馬公市", "2026-08-30").status, "unknown");
  const opening = dayPlan(penghu, undefined, "馬公市", "2026-09-06");
  assert.deepEqual(opening.streams, ["garbage"]);
  assert.match(opening.scope.en, /13:30/);
});
