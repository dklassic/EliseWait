import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {eligible} from "../crates/trash-web/static/stop-schedules.js";
import {hsinchuStopStatus} from "../crates/trash-web/static/pickup-services.js";

const json = async file => JSON.parse(await readFile(file,"utf8"));
const guide = await json("dist/data/guide.json"), area = guide.areas.find(a=>a.id==="hsinchu-city");
const {records} = await json("dist/data/snapshots/"+area.schedule_source+".json");
const edition = await json("data/stop-timetables/hsinchu-city.json");
const byId = new Map(records.map(r=>[r.id,r]));
const lookup = (row,date,stream) => eligible(row,date,stream,[],guide.calendars[area.id],true);
const field = "2026-12-04";

test("the 3,406-stop EPB export identifies cleaning districts and respects narrower source conditions", ()=>{
  assert.equal(records.length,3406);
  assert.equal(Object.keys(edition.visits).length,edition.published_rows);
  assert.equal(byId.size,edition.published_rows);
  assert.equal(records.filter(r=>r.district).length,3405);
  assert.equal(records.filter(r=>r.days?.garbage?.length).length,3400);
  assert.equal(records.filter(r=>r.point_basis==="house_number").length,1077);
  for(const row of records){
    const ref=edition.visits[row.id];
    assert.equal(ref.start,row.time);assert.equal(ref.end,row.end_time);
    assert.equal(row.timetable_source_url,edition.source_url);
    if(ref.district) assert.equal(ref.district,row.district);
    for(const d of row.days?.garbage || [])assert.ok(ref.garbage.includes(d));
    for(const d of row.days?.recycling || [])assert.ok(ref.recycling.includes(d));
  }
  const east=byId.get("hsinchu-5243073f4f29a56c70b6");
  assert.equal(lookup(east,field,"general"),true);
  assert.equal(lookup(east,field,"recycling"),false);
  assert.equal(lookup(east,"2026-12-05","recycling"),true);
  assert.equal(lookup(east,"2026-12-06","general"),false);
  assert.equal(lookup(east,"2026-12-02","general"),false);
  assert.equal(lookup(east,"2026-11-27","general"),false);
  const narrower=byId.get("hsinchu-2ded3f0535417e954320");
  assert.deepEqual(narrower.days.garbage,[2,6]);
  const conflict=byId.get("hsinchu-f690788f3486310eb184");
  assert.equal(conflict.district,"北區");assert.equal(conflict.lat,null);
  const holiday=byId.get("hsinchu-60b27a8b15f7d22126c4");
  assert.equal(holiday.days,undefined);assert.equal(lookup(holiday,field,"general"),false);
});

test("the current-day city map handoff is limited to independently opened stop cards", ()=>{
  const status=area.official_stop_status;
  assert.equal(status.stops.length,2);
  for(const stop of status.stops){
    const row=byId.get(stop.id),link=hsinchuStopStatus(area,row,"general",field,field);
    assert.ok(link.includes(stop.url.replaceAll("&","&amp;")));assert.ok(link.includes(row.addr));
    assert.equal(hsinchuStopStatus(area,row,"recycling",field,field),"");
    assert.equal(hsinchuStopStatus(area,row,"general",field,"2026-12-05"),"");
    assert.equal(hsinchuStopStatus(area,row,"general","2027-01-04","2027-01-04"),"");
    for (const changed of [{addr:"other"}, {sequence:-1}, {timetable_source_url:"other"}, {days:{garbage:[2]}},
      {district:"香山區"}, {time:"18:00"}, {scheduled_plate:"other"}]){
      assert.equal(hsinchuStopStatus(area,{...row,...changed},"general",field,field),"");
    }
  }
});

test("the published pickup preview opens the exact municipal stop card and withholds it outside service",async()=>{
  const {runBrowserAudit}=await import("./browser-harness.mjs");
  assert.deepEqual(await runBrowserAudit("hsinchu-stop-status-acceptance.mjs","#guide?area=taipei&lang=en"),{cards:2});
});
