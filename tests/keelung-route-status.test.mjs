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

test("Friday garbage pickups open the exact published city route and name the selected address and window", () => {
  assert.deepEqual(area.official_status_routes.map(r => [r.route, r.visits.length]), [["1-1",15],["29-1",20]]);
  for (const service of area.official_status_routes) {
    const link = new URL(service.url);
    assert.equal(link.origin, "https://green-cycle.klcg.gov.tw");
    assert.equal(new URLSearchParams(link.hash.split("?")[1]).get("routeName"), service.label);
    for (const visit of service.visits) {
      const row = rows.find(r => r.id === visit);
      assert.ok(eligible(row, fri, "general", [], guide.calendars.keelung, guide.daily_routes.keelung.reported_streams));
      assert.ok(show(row).includes(service.url.replace("&", "&amp;")));
      assert.ok(show(row).includes(row.addr));
      assert.ok(show(row).includes(row.time + "–" + row.end_time));
    }
  }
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
