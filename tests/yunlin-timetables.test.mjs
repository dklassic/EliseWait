import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {pickupServices} from "../crates/trash-web/static/pickup-services.js";
import {eligible, timetableQualifier} from "../crates/trash-web/static/stop-schedules.js";
import {state} from "../crates/trash-web/static/common.js";
import {buildTruckCoverage} from "../scripts/build-truck-coverage.mjs";

const json = async path => JSON.parse(await readFile(path, "utf8"));
const snap = await json("dist/data/snapshots/yunlin-reviewed-stop-schedule.json");
const guide = await json("dist/data/guide.json");
const area = guide.areas.find(area => area.id === "yunlin");
const rows = district => snap.records.filter(row => row.district === district);
const visit = (code, seq) => snap.records.find(row => row.route_id === code && row.sequence === seq);

test("Beigang’s 2026 morning and evening collections preserve route-specific recycling and actual sequence scope", () => {
  assert.equal(rows("北港鎮").length, 184);
  assert.equal(new Set(rows("北港鎮").map(r => r.route_id)).size, 10);
  const stop = visit("P65120016", 1);
  assert.equal(stop.addr, "大同路、巨人高中");
  assert.equal(stop.time, "06:25");
  assert.ok(eligible(stop, "2026-12-04", "general", []));
  assert.equal(eligible(stop, "2026-12-04", "recycling", []), false);
  assert.ok(eligible(stop, "2026-12-07", "recycling", []));
  assert.equal(eligible(stop, "2027-01-04", "general", []), false);
  assert.equal(visit("P65120013", 23), undefined);
  assert.equal(visit("P65120014", 24), undefined);
  assert.equal(visit("P65120015", 15), undefined);
  assert.equal(visit("P65120015", 14).addr, "介壽街、福壽街口");
  assert.equal(visit("P65120011", 4).visit_kind, "segment");
  assert.equal(visit("P65110020", 1).route_order_known, false);
  assert.equal(visit("P65120013", 1).route_complete, false);
});

test("Kouhu localities cite the township’s landmark minutes and carry neither pins nor a stop-by-stop route", () => {
  const local = rows("口湖鄉");
  assert.equal(local.length, 25);
  assert.equal(new Set(local.map(r => r.route_id)).size, 5);
  assert.ok(local.every(r => r.visit_kind === "locality" && r.route_order_known === false && r.lat === null && r.lon === null));
  state.lang = "en";
  assert.equal(timetableQualifier(local[0]), "Published time for this locality");
  const fridayRoute = visit("P65320005", 1);
  assert.ok(eligible(fridayRoute, "2026-12-04", "recycling", []));
  assert.equal(eligible(visit("P65320001", 1), "2026-12-04", "recycling", []), false);
  const links = pickupServices(guide, area, "口湖鄉");
  assert.ok(links.includes(local[0].local_timetable_url.replaceAll("&", "&amp;")));
  assert.ok(links.includes("Kouhu’s separate Tuesday and Friday fixed-site timetable"));
  assert.ok(links.includes("all 20 townships"));
  assert.ok(!pickupServices(guide, area, "北港鎮").includes("Kouhu’s separate"));
});

test("next year’s report retains the ordinary county routes while 2026 Beigang awaits a new edition", async () => {
  const byArea = report => report.areas.find(a => a.id === "yunlin");
  const now = byArea(await buildTruckCoverage("dist", "2026-12-04"));
  const next = byArea(await buildTruckCoverage("dist", "2027-01-04"));
  assert.equal(now.schedule.visits - next.schedule.visits, 184);
  assert.equal(next.schedule.district_counts["北港鎮"].visits, 0);
  assert.equal(next.schedule.district_counts["口湖鄉"].visits, 25);
});

test("Citong’s operator handoff reproduces the four visible route options for 76 individually matched garbage visits", async () => {
  const {countyRoutePicker} = await import("../crates/trash-web/static/pickup-services.js");
  const today = "2026-12-04";
  const show = (r, stream="general", date=today) => countyRoutePicker(area, r, stream, date, today);
  assert.deepEqual(area.official_status_routes.map(r => r.visits.length), [19, 17, 19, 21]);
  assert.equal(snap.records.filter(r => show(r)).length, 76);
  const stop = visit("P64720005", 19);
  for (const expected of ["https://www.gup.com.tw/garbageMap/", "責任區1莿桐.埔子.大美", "19", "埔子小公園", "19:40"]) {
    assert.ok(show(stop).includes(expected));
  }
  assert.equal(show(stop, "recycling"), "");
  assert.equal(show(stop, "general", "2026-12-05"), "");
  assert.equal(show(visit("P64720002", 18)), "");
  const conflict = visit("P64720005", 8);
  assert.equal(eligible(conflict, today, "general", []), false);
  assert.equal(eligible(conflict, "2026-11-27", "general", []), true);
  assert.deepEqual(visit("P64720002", 18).days.garbage, [1, 2, 4, 5]);
  assert.deepEqual(visit("P64720002", 18).days_correction.garbage.unconfirmed_days, [6, 7]);
  const report = (await json("dist/data/truck-coverage.json")).areas.find(a => a.id === "yunlin");
  assert.equal(report.official_route_status_pages.reduce((s, r) => s + r.visits, 0), 76);
  assert.equal(report.capabilities.stop_gps.visits, 0);
});
