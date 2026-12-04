import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {publishedStreetGeometry, publishedStreetShape} from "../crates/trash-web/static/stop-preview.js";
import {resolvePosition} from "../crates/trash-web/static/location-boundaries.js";

const read = name => JSON.parse(readFileSync(name,"utf8"));
const guide = read("dist/data/guide.json");
const area = guide.areas.find(row => row.id === "taoyuan");
const snapshot = read("dist/data/snapshots/" + area.schedule_source + ".json");
const index = read("data/stop-locations/taoyuan.json");
const boundaries = read("crates/trash-web/static/location-boundaries.json");

test("the city coordinates attach to the exact two Ministry registers and preserve municipal districts", () => {
  const pins = snapshot.records.filter(row => row.lat != null || row.lon != null);
  assert.equal(pins.length,36);
  for (const stop of pins) {
    const route = index.routes[stop.route_id], point = route.points[stop.id];
    assert.deepEqual([stop.addr,stop.sequence,stop.time,stop.lat,stop.lon],
      [point.addr,point.sequence,point.time,point.lat,point.lon]);
    assert.equal(stop.point_basis,"operator_stop");
    assert.equal(stop.point_source_url,index.catalog);
    assert.deepEqual(resolvePosition(boundaries,stop.lat,stop.lon),{area:"taoyuan",district:route.district});
  }
  assert.ok(snapshot.records.filter(r => r.route_id === "H33020039").every(r => r.lat === null && r.lon === null));
});

test("the two municipal paths retain their vertices, material, service weekdays and expiry", () => {
  const bade = snapshot.records.find(r => r.route_id === "H33420001");
  const fuxing = snapshot.records.find(r => r.route_id === "H33620005");
  const selected = (stop, date, stream="general") => publishedStreetShape(snapshot, area, stop, stream, date);
  const expected = [[bade,"2026-12-04","MultiLineString",[207,114]],[fuxing,"2026-12-07","LineString",[1579]]];
  for (const [stop, date, type, lengths] of expected) {
    const entry = selected(stop,date);
    const doc = read("dist/data/snapshots/" + entry.asset + ".json");
    const geometry = publishedStreetGeometry(entry,doc);
    const parts = type === "MultiLineString" ? geometry.coordinates : [geometry.coordinates];
    assert.equal(geometry.type,type);
    assert.deepEqual(parts.map(p => p.length),lengths);
    assert.equal(selected(stop,date,"recycling"),null);
    assert.equal(selected(stop,"2027-01-04"),null);
  }
  assert.equal(selected(fuxing,"2026-12-04"),null);
  assert.equal(selected(bade,"2026-12-06"),null);
});

test("the official live lookup names only visits verified on the current Friday garbage page", async () => {
  const {taoyuanStopPicker} = await import("../crates/trash-web/static/pickup-services.js");
  const date = "2026-12-04", friday = (row, stream="general") => taoyuanStopPicker(area,row,stream,date,date);
  const handoffs = snapshot.records.filter(row => !!friday(row));
  assert.equal(handoffs.length,35);
  const stop = handoffs.find(row => row.route_id === "H33620005" && row.sequence === 21);
  const html = friday(stop);
  for (const label of ["即時動態","復興區","羅浮線","管制站","https://route.tyoem.gov.tw/"]) assert.ok(html.includes(label));
  assert.equal(friday(stop,"recycling"),"");
  assert.equal(friday(stop,"food"),"");
  assert.equal(taoyuanStopPicker(area,stop,"general",date,"2026-12-05"),"");
  assert.equal(taoyuanStopPicker(area,stop,"general","2026-12-07","2026-12-07"),"");
  assert.equal(taoyuanStopPicker(area,stop,"general","2027-01-08","2027-01-08"),"");
  assert.equal(friday(snapshot.records.find(row => row.route_id === "H33620005" && row.sequence === 9)),"");
  assert.equal(friday({...stop,addr:"<script>alert(1)</script>"}).includes("<script>"),false);
  assert.equal(friday({...stop,id:"unverified"}),"");
});
