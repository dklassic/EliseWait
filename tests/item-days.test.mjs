import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { itemPickupPlan, itemPickupSummary, pickupService } from "../crates/trash-web/static/item-days.js";

const calendar = {
  weekdays: [1, 2, 4, 5, 6],
  streams: ["garbage", "food", "recycling"],
  recycling_group: [{ days: [1, 5] }, { days: [2, 4, 6] }],
  exception: [
    { dates: ["2026-02-15", "2026-02-16", "2026-02-20"], status: "special" },
    { dates: ["2026-02-17", "2026-02-18", "2026-02-19"], status: "suspended" },
  ],
};
const pickup = { action_kind: "pickup", stream: "recycling", days: [1, 5] };
const options = { date: "2026-02-16", calendar };

test("the LED lamp uses the recycling crew's timetable while fan parts use separate services", () => {
  const routes = { weekdays: [["garbage"], ["recycling"], [], [], [], [], []], districts: {} };
  const args = { routes, date: "2026-12-07" };
  const lamp = { stream: "general", action_kind: "pickup", pickup_stream: "recycling" };
  const lampPlan = itemPickupPlan([lamp], args);
  assert.equal(pickupService(lamp), "recycling");
  assert.deepEqual(lampPlan.days, [2]);
  assert.equal(lampPlan.next, "2026-12-08");
  assert.match(itemPickupSummary(lampPlan), /資源回收車/);
  const fan = { stream: "general", action_kind: "components", steps: [
    { label: { en: "Fan body", "zh-Hant-TW": "扇身" }, action_kind: "pickup", pickup_stream: "general" },
    { label: { en: "Battery", "zh-Hant-TW": "電池" }, action_kind: "pickup", pickup_stream: "recycling" },
  ] };
  const fanPlan = itemPickupPlan([fan], args);
  assert.equal(pickupService(fan), undefined);
  assert.equal(fanPlan.kind, "components");
  assert.deepEqual(fanPlan.steps.map(s => [s.label.en, s.plan.stream, s.plan.days]),
    [["Fan body", "general", [1]], ["Battery", "recycling", [2]]]);
  assert.equal(pickupService({ stream: "recycling", action_kind: "dropoff" }), undefined);
});

test("dates use material-specific regular weekdays, including confirmed exceptions and rule dates", () => {
  const flat = itemPickupPlan([pickup], options);
  assert.deepEqual(flat.days, [1, 5]);
  assert.equal(flat.notice.status, "special");
  assert.equal(flat.next, "2026-02-23");
  const packaging = itemPickupPlan([{ ...pickup, days: [2, 4, 6] }], { ...options, date: "2026-02-17" });
  assert.equal(packaging.notice.status, "suspended");
  assert.equal(packaging.next, "2026-02-21");
  assert.equal(itemPickupPlan([{ ...pickup, effective_to: "2026-02-21" }], options).next, undefined);
  assert.equal(itemPickupPlan([pickup], { ...options, nextRuleChange: "2026-02-22" }).next, undefined);
  assert.equal(itemPickupPlan([{ ...pickup, days: [] }], options).kind, "unknown");
});

test("a stop-level union is labeled and is never reported as a village timetable", () => {
  const routes = { weekdays: Array.from({ length: 7 }, () => ["recycling"]),
    districts: { "石門區": [["garbage"], [], [], ["recycling"], [], [], []] } };
  const args = { date: "2026-12-02", district: "石門區", routes };
  const rule = { action_kind: "pickup", stream: "recycling" };
  const plan = itemPickupPlan([rule], args);
  assert.equal(plan.scope, "stops");
  assert.deepEqual(plan.days, [4]);
  assert.equal(plan.next, "2026-12-03");
  assert.equal(itemPickupPlan([rule], { ...args, village: "富基里" }).kind, "stop");
  assert.equal(itemPickupPlan([rule], { ...args, district: "unverified" }).kind, "stop");
  assert.equal(itemPickupPlan([rule], { ...args, district: "" }).days.length, 7);
});

test("schedules are withheld for drop-off, booking, unresolved scope or condition, and missing local rules", () => {
  for (const [records, kind] of [
    [[{ ...pickup, action_kind: "dropoff" }], "dropoff"],
    [[{ ...pickup, action_kind: "booking" }], "booking"],
    [[{ ...pickup, district: "X" }], "location"],
    [[{ ...pickup, condition: "clean" }], "condition"],
    [[pickup, pickup], "ambiguous"],
    [[], "unknown"],
  ]) {
    const plan = itemPickupPlan(records, options);
    assert.equal(plan.kind, kind);
    assert.equal(plan.next, undefined);
  }
});

test("item dates respect township route days, exchanges and unidentified materials", () => {
  function plan(area, district, stream, date) {
    const file = new URL("../data/calendars/" + area + ".toml", import.meta.url);
    const calendar = JSON.parse(execFileSync("python3", ["-c",
      "import json,sys,tomllib; print(json.dumps(tomllib.load(open(sys.argv[1], 'rb'))))",
      decodeURIComponent(file.pathname)], {encoding: "utf8"}));
    return itemPickupPlan([{action_kind: "pickup", stream}], {calendar, district, date});
  }
  const downtown = plan("taoyuan", "桃園區", "recycling", "2026-12-09");
  const mountain = plan("taoyuan", "復興區", "recycling", "2026-12-09");
  assert.deepEqual(downtown.days, [1, 2, 4, 5, 6]);
  assert.equal(downtown.next, "2026-12-10");
  assert.deepEqual(mountain.days, [1, 2, 3, 4, 5]);
  assert.equal(mountain.next, "2026-12-09");
  assert.equal(mountain.scope, "stops");
  assert.equal(mountain.districtEn, "Fuxing");
  const exchange = plan("lienchiang", "南竿鄉", "recycling", "2026-12-10");
  assert.equal(exchange.next, "2026-12-11", "a points exchange is a separate event from curbside collection");
  const food = plan("kinmen", "烏坵鄉", "food", "2026-12-09");
  assert.equal(food.kind, "stop");
  assert.equal(food.next, undefined);
  const holiday = plan("yilan", "頭城鎮", "general", "2026-02-20");
  assert.equal(holiday.notice.status, "suspended");
  assert.equal(holiday.next, "2026-02-22");
});
