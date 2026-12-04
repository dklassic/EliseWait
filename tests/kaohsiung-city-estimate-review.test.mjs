import assert from "node:assert/strict";
import test from "node:test";
import {reviewCityEstimates} from "../scripts/review-kaohsiung-city-estimates.mjs";

// Synthetic source rows exercise ambiguity and timing rules independently of the field evidence.
const date = "2026-12-04", time = h => Date.parse(date + "T" + h + "+08:00");
const stop = {id:"a",route_id:"示例區-一-1",district:"示例區",responsibility:"一",run:"1",village:"測試里",
  addr:"測試路1號前",time:"16:00",end_time:"16:06",lat:22.64,lon:120.30,days:{recycling:[5]}};
const row = {area:stop.district,area_name:"一",trips_name:"1",village:stop.village,caption:stop.addr,
  today_s:stop.time,today_e:stop.end_time,estime_s:stop.time,estime_e:stop.end_time,task:"資收",car_licence:"TEST-1"};
const fix = {car:"TEST-1",x:"120.30",y:"22.64",time:"2026-12-04T16:01:00"};
const read = (source, stamp, data) => ({source,file:source+stamp,started:time(stamp)-1000,
  received:time(stamp),payload:{success:true,errorCode:0,data}});
function review({stops=[stop], previous=[row], current=[row], gps=[fix], receipt="16:01:15", publication="16:00:05"} = {}) {
  return reviewCityEstimates(stops, read("estimates","14:23:00",previous),
    [read("estimates",publication,current),read("observations",receipt,gps)],date,time("16:06:00")).scopes;
}
test("a unique in-service field fix corroborates the same plate and matched visits across city downloads", () => {
  const [scope] = review();
  assert.deepEqual(scope.visits,["a"]);
  assert.equal(scope.anchors[0].distance_m,0);
  for (const change of [
    {previous:[{...row,car_licence:"OTHER"}]}, {current:[row,row]}, {current:[row,{...row,area:"他區"}]},
    {gps:[fix,fix]}, {gps:[{...fix,x:"120.31"}]}, {gps:[{...fix,time:"2026-12-04T15:56:00"}]},
    {gps:[{...fix,time:"2026-12-04T16:04:00"}]}, {stops:[stop,{...stop,id:"b",addr:"測試路2號前"}]},
    {publication:"15:59:00"}, {publication:"16:01:05"}, {stops:[{...stop,days:{recycling:[2]}}]},
  ]) assert.deepEqual(review(change),[]);
});

test("a printed street segment or multi-lane range cannot anchor or acquire a single-stop estimate", () => {
  for (const addr of ["測試一至二巷口", "測試路1～7號", "測試路沿線"]) {
    const segment = {...row, caption:addr};
    assert.deepEqual(review({stops:[{...stop,addr}],previous:[segment],current:[segment]}),[]);
  }
});

test("an intervening city revision cannot move a previously observed GPS fix into its new forecast", () => {
  const earlier = read("estimates","16:00:05", [row]);
  const later = read("estimates","16:01:05", [{...row,estime_s:"16:01",estime_e:"16:07"}]);
  const fleet = read("observations","16:01:15",[fix]);
  const baseline = read("estimates","14:23:00",[row]);
  const run = reads => reviewCityEstimates([stop],baseline,reads,date,time("16:06:00")).scopes;
  const [scope] = run([earlier,later,fleet]);
  assert.equal(scope.anchors[0].city_file, earlier.file);
  assert.deepEqual(scope.anchors[0].city_window, [row.estime_s,row.estime_e]);
  assert.deepEqual(run([later,fleet]), []);
});

test("a device naming another co-located house cannot anchor the selected stop", () => {
  const next = {...stop, id:"b", addr:"測試路2號前", time:"16:07", end_time:"16:10"};
  const named = location => review({stops:[stop,next], gps:[{...fix,location}]});
  assert.deepEqual(named("測試里 測試路2號前"), []);
  assert.deepEqual(named("測試里 測試路1號前")[0].visits, ["a"]);
});
