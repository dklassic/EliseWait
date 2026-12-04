import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {chiayiObservation, chiayiVisit} from "../crates/trash-web/static/chiayi-live.js";

const json = async file => JSON.parse(await readFile(file, "utf8"));
const trip = await json("data/vehicle-reviews/chiayi-guohua.json");
const area = {id:"chiayi-city", chiayi_street_trip:trip};
const {records,resources} = await json("data/snapshots/chiayi-city-reviewed-stop-schedule.json");
const field = Object.values(await json("data/truck-coverage-evidence.json"))
  .flatMap(key=>key["chiayi-city"] || []).find(r=>r.kind === "field_street_motion");
const date = field.date, clock = time => Date.parse(date + "T" + time + "+08:00");
const visits = trip.stops.map(stop=>records.find(row=>row.id === stop.id));
const fixes = field.samples.map(s=>({id:field.plate,route:field.service,lat:s.lat,lon:s.lon,address:s.caption,when:clock(s.when)}));
const now = field.samples.map(s=>Date.parse(s.received));

test("only the two published crossings on the reviewed Friday garbage service get a street observation", () => {
  assert.equal(resources[trip.route_id].sha256,trip.schedule_resource_sha256);
  assert.deepEqual(records.filter(row=>row.point_basis === "road_intersection").map(r=>r.id).sort(),field.visits.toSorted());
  assert.equal(chiayiVisit(area,visits[0],date,"general"),null);
  for (const row of visits.slice(1)) {
    for (const change of [{id:"other"}, {route_id:"II20027"}, {time:"17:40"}, {addr:"different"}, {sequence:0},
      {district:"東區"}, {lat:null}, {point_source_url:"changed"}, {source_url:"changed"}, {days:{garbage:[4]}}])
      assert.equal(chiayiVisit(area,{...row,...change},date,"general"),null);
    for (const [day,stream] of [["2026-12-03","general"],["2026-12-05","general"],["2027-01-08","general"],[date,"recycling"]])
      assert.equal(chiayiVisit(area,row,day,stream),null);
    const visit = chiayiVisit(area,row,date,"general");
    assert.ok(visit);
    for (let i=0; i<fixes.length; i++) {
      const actual = chiayiObservation(visit,[fixes[i]],now[i],i ? fixes[i-1] : undefined);
      if (i >= 3) { assert.equal(actual,null); continue; }
      assert.equal(actual.vehicle,fixes[i]);
      assert.equal(actual.crossingPosition,"north");
      assert.equal(!!actual.southbound,i>0);
      assert.equal(actual.progress,undefined);
      assert.equal(actual.prediction,undefined);
      assert.equal(actual.previousVehicle,i ? fixes[i-1] : undefined);
    }
  }
});

test("street motion requires corroborated fixes on one exclusive plate and service", () => {
  const visit = chiayiVisit(area,visits[2],date,"general");
  const fix = fixes[1], prev = fixes[0];
  const observe = (rows,prior=prev,time=now[1]) => chiayiObservation(visit,rows,time,prior);
  for (const changed of [{id:"another"}, {route:"7"}, {address:"嘉義市西區 中山路"},
    {address:"嘉義市東區 國華街"}, {lat:23.48,lon:120.45}, {lat:Infinity}, {when:now[1]+1}])
    assert.equal(observe([{...fix,...changed}]),null);
  for (const competing of [{...fix,id:"another"}, {...fix,route:"other"}, {...fix,lat:fix.lat+0.0001}])
    assert.equal(observe([fix,competing]),null);
  assert.equal(observe([fix],prev,fix.when+480000),null);
  assert.equal(observe([fix],prev,visit.closes),null);
  assert.equal(observe([{...prev,when:fix.when}],fix),null);
  assert.equal(observe([fix],{...fix,lat:fix.lat-0.00003}),null);
  assert.equal(observe([fix],{...prev,when:fix.when-1000}),null);
  assert.equal(observe([fix],{...prev,route:"other"}).southbound,undefined);
  assert.equal(observe([fix],{...prev,when:visit.opens}).southbound,undefined);
  assert.deepEqual(observe([fix],fix),{vehicle:fix,crossingPosition:"north"});
});
