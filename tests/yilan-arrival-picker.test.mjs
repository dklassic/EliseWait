import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {countyRoutePicker} from "../crates/trash-web/static/pickup-services.js";
import {eligible} from "../crates/trash-web/static/stop-schedules.js";

const json = path => JSON.parse(readFileSync(path,"utf8"));
const guide = json("dist/data/guide.json");
const area = guide.areas.find(a => a.id === "yilan");
const rows = json("dist/data/snapshots/yilan-stop-schedule.json").records;
const report = json("dist/data/truck-coverage.json").areas.find(a => a.id === "yilan");
const routeURL = "https://clean.ilepb.gov.tw/garbageMap/";
const fri = "2026-12-04";
const school = rows.find(r => r.id === "7e6e0383d854725e733e");
const show = (row, stream="general", date=fri, today=date) => countyRoutePicker(area,row,stream,date,today);

test("Luodong’s twelve published route selectors retain 62 weekday-qualified general-garbage visits", () => {
  assert.equal(area.tracker_url,routeURL);
  assert.equal(rows.length,3008);
  const counts = [8,3,7,3,5,6,1,2,3,8,6,10];
  assert.deepEqual(area.official_status_routes.map(s => s.visits.length),counts);
  assert.deepEqual(report.official_route_status_pages.map(s => s.visits),counts);
  assert.equal(report.capabilities.city_estimate.visits,0);
  assert.equal(report.capabilities.stop_gps.visits,0);
  for (const service of area.official_status_routes) {
    assert.equal(service.district,"羅東鎮");
    for (const id of service.visits) {
      const r = rows.find(row => row.id === id);
      assert.ok(eligible(r,fri,"general",[],guide.calendars.yilan,guide.daily_routes.yilan.reported_streams));
      for (const label of [routeURL,service.label,r.district,r.addr,r.time]) assert.ok(show(r).includes(label),label);
    }
  }
  assert.deepEqual([school.addr,school.sequence,school.time],["成功國小側門【夜間定點】",12,"18:19"]);
  assert.equal(school.days_correction.garbage.verified_from,fri);
});

test("a disputed/unregistered stop, different route, off day or material cannot inherit a live picker", () => {
  for (const stream of ["food","recycling",""]) assert.equal(show(school,stream),"");
  for (const day of ["2026-12-02","2026-12-05","2026-12-09"]) assert.equal(show(school,"general",day),"");
  assert.equal(show(school,"general",fri,"2026-12-06"),"");
  for (const change of [{id:"other"},{route_id:"other"},{district:"三星鄉"},{service_days:[2]},{days_correction:{}},{note:"disputed"}]) {
    assert.equal(show({...school,...change}),"");
  }
  const different = rows.find(r => r.route_id === school.route_id && r.sequence === 13);
  assert.equal(show(different),"");
  assert.equal(show(rows.find(r => r.addr === "宜蘭橋迴轉" && r.route.includes("資源回收車")), "recycling"),"");
});
