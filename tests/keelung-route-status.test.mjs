import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {keelungRouteStatus} from "../crates/trash-web/static/pickup-services.js";
import {eligible} from "../crates/trash-web/static/stop-schedules.js";

const json = path => JSON.parse(readFileSync(path, "utf8"));
const guide = json("dist/data/guide.json");
const area = guide.areas.find(a => a.id === "keelung");
const rows = json("dist/data/snapshots/keelung-stop-schedule.json").records;
const selected = rows.find(r => r.id === "65f15b315e1fc1c5020f64e4");
const fri = "2026-12-04";
const show = (row, date=fri, stream="general", now=date) => keelungRouteStatus(area, row, stream, date, now);

test("Published garbage pickups open the exact published city route and name the selected address and window", () => {
  assert.equal(area.official_status_routes.length, 53);
  assert.equal(new Set(area.official_status_routes.flatMap(r => r.visits)).size, 849);
  const districts = new Set();
  const serviceDates = ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", fri, "2026-12-05"];
  for (const service of area.official_status_routes) {
    const link = new URL(service.url);
    assert.equal(link.origin, "https://green-cycle.klcg.gov.tw");
    assert.equal(new URLSearchParams(link.hash.split("?")[1]).get("routeName"), service.label);
    for (const visit of service.visits) {
      const row = rows.find(r => r.id === visit);
      districts.add(row.district);
      const day = row.days.garbage.includes(5) ? 5 : row.days.garbage[0] % 7;
      const date = serviceDates[day];
      assert.ok(eligible(row, date, "general", [], guide.calendars.keelung, guide.daily_routes.keelung.reported_streams));
      const rendered = show(row, date);
      assert.ok(rendered.includes(service.url.replace("&", "&amp;")));
      assert.ok(rendered.includes(row.addr) && rendered.includes(row.time + "–" + row.end_time));
    }
  }
  assert.equal(districts.size, 7);
  assert.deepEqual([selected.addr, selected.time, selected.end_time], ["中山一路191號巷口","18:18","18:23"]);
});

test("service date, stream, reviewed visit and run must match the city route", () => {
  assert.equal(show(selected, fri, "general", "2026-12-05"), "");
  for (const date of ["2026-11-30", "2026-12-06", "2026-12-09"]) assert.equal(show(selected,date),"");
  for (const stream of ["food","recycling",""]) assert.equal(show(selected, fri, stream), "");
  for (const changed of [{id:"unreviewed"}, {route_id:"29-2"}, {route:"other"}, {days_correction:{}}])
    assert.equal(show({...selected, ...changed}), "");
  const mismatches = rows.filter(r => ["1-1","29-1"].includes(r.route_id) && !show(r));
  assert.deepEqual(mismatches.map(r => r.addr).sort(),
    ["八堵路127巷","水源路1巷","源遠路27號(八堵國小)","中山路21號巷口","新生路102巷口"].sort());
});

test("dated weekday restrictions and a conflicting district keep unqualified city links out", () => {
  const service = area.official_status_routes.find(r => r.route === "24-1");
  assert.equal(service.visits.length, 8);
  for (const id of service.visits) {
    const row = rows.find(r => r.id === id);
    assert.deepEqual(row.days.garbage, [2, 4, 6]);
    assert.equal(show(row, fri), "");
    assert.ok(show(row, "2026-12-05").includes("24-1"));
  }
  const discrepancy = rows.filter(r => r.route_id === "42-1");
  assert.ok(discrepancy.length > 0 && discrepancy.every(r => r.district === "信義區"));
  assert.ok(discrepancy.every(r => show(r) === ""));
});

test("both separately numbered evening trips expose the precise new route and its individual window", () => {
  for (const [route, count, address, start] of [["24-2", 12, "新西街56號", "17:00"], ["38-2", 7, "中船路20號", "19:45"]]) {
    const trip = area.official_status_routes.find(r => r.route === route);
    assert.equal(trip.visits.length, count);
    const first = rows.find(r => r.route_id === route && r.sequence === 1);
    assert.equal(first.addr, address);
    assert.equal(first.time, start);
    assert.ok(show(first).includes(trip.url.replace("&", "&amp;")));
    assert.equal(show(first, fri, "recycling"), "");
    assert.equal(show(first, "2026-12-09"), "");
  }
});
