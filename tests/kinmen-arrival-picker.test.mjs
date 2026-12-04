import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {countyRoutePicker} from "../crates/trash-web/static/pickup-services.js";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const area = read("dist/data/guide.json").areas.find(a => a.id === "kinmen");
const rows = read("dist/data/snapshots/kinmen-reviewed-stop-schedule.json").records;
const route = rows.filter(r => r.route_id === "W89120001");
const stop = route.find(r => r.addr === "前埔25號旁"), fri = "2026-12-04";
const show = (row, stream="general", date=fri, now=date) => countyRoutePicker(area,row,stream,date,now);

test("Jinhu East links only its independently matched 17:20 general-garbage visit", () => {
  assert.equal(route.length,11);
  const supported = rows.filter(r => show(r));
  assert.deepEqual(supported.map(r => [r.addr,r.time,r.sequence]), [["前埔25號旁","17:20",1]]);
  const link = show(stop);
  for (const label of ["https://www.gup.com.tw/garbageMap/","金門縣","金湖鎮","東線","前埔25號旁","17:20"]) {
    assert.ok(link.includes(label));
  }
  const conflict = route.find(r => r.addr === "料羅代天巡狩旁");
  assert.equal(conflict.time,"18:50");
  assert.equal(show(conflict),"");
  const report = read("dist/data/truck-coverage.json").areas.find(a=>a.id==="kinmen");
  assert.equal(report.official_route_status_pages.length,1);
  assert.equal(report.official_route_status_pages[0].visits,1);
  assert.equal(report.capabilities.city_estimate.visits,0);
});

test("wrong township, register, service date and material suppress the operator stop lookup", () => {
  for (const stream of ["recycling","food",""]) assert.equal(show(stop,stream),"");
  assert.equal(show(stop,"general","2026-12-05"),"");
  assert.equal(show(stop,"general",fri,"2026-12-06"),"");
  for (const change of [{district:"金城鎮"},{route:"西線"},{source_url:""},{id:"other"}, {days:{garbage:[2]}}])
    assert.equal(show({...stop,...change}),"");
});
