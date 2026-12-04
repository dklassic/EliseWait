import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {eligible, relativeWindow} from "../crates/trash-web/static/stop-schedules.js";

const snapshot = JSON.parse(await readFile("data/snapshots/hualien-reviewed-stop-schedule.json", "utf8"));
const local = "https://www.ji-an.gov.tw/clean/news/RcffdTzw7ukv";
const fixed = snapshot.records.filter(row => row.window_source_url === local);
const find = (route, sequence) => fixed.find(row => row.route_id === route && row.sequence === sequence);

test("Ji’an’s direct fixed-site edition supplies the current times and each run’s actual order", () => {
  assert.equal(fixed.length, 18);
  assert.equal(new Set(fixed.map(row => row.route_id)).size, 10);
  const corrected = fixed.filter(row => row.route_id === "U97310019").sort((a,b) => a.sequence-b.sequence);
  assert.deepEqual(corrected.map(row => [row.time, row.end_time]), [["14:50","15:10"],["15:20","15:40"],["15:50","16:10"]]);
  assert.ok(fixed.every(row => row.lat === null && row.lon === null && row.source_url === snapshot.resources[row.route_id].url));
  assert.equal(eligible(corrected[0], "2026-12-06", "recycling", []), true);
  assert.equal(eligible(corrected[0], "2026-12-04", "recycling", []), false);
  assert.equal(eligible(corrected[0], "2026-12-05", "general", []), false);
  assert.ok(relativeWindow("14:50","15:10", 15*60));
  assert.equal(relativeWindow("14:50","15:10", 15*60+11), "");
  assert.ok(find("U97310017", 2).addr.includes("38號對面"));
  assert.ok(find("U97310018", 2).addr.includes("往南下450公尺"));
});

test("expired or ambiguous locations and conflicting bridge recycling weekdays stay off their old runs", () => {
  for (const code of ["U97300015","U97310020","U97310021"]) {
    assert.equal(find(code, 1), undefined);
    assert.equal(find(code, 2).route_complete, false);
  }
  assert.ok(!fixed.some(row => row.addr.includes("北昌")));
  const night = snapshot.records.filter(row => row.route_id === "U97320001");
  assert.equal(night.length, 50);
  assert.ok(night.every(row => !row.window_source_url));
});

test("Ji’an’s poster belongs to its own pickup panel and keeps the township’s regular material guidance", async () => {
  const {pickupServices} = await import("../crates/trash-web/static/pickup-services.js");
  const {weeklyPlan} = await import("../crates/trash-web/static/collection-days.js");
  const guide = JSON.parse(await readFile("dist/data/guide.json", "utf8"));
  const area = guide.areas.find(area => area.id === "hualien");
  assert.ok(pickupServices(guide, area, "吉安鄉").includes(local));
  assert.ok(!pickupServices(guide, area, "花蓮市").includes(local));
  assert.deepEqual(weeklyPlan(guide.calendars.hualien, undefined, "吉安鄉", 1).streams.sort(), ["food", "garbage", "recycling"]);
});
