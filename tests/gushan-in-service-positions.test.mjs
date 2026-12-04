import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {gushanObservationHistory, gushanView, indexGushanEstimates} from "../crates/trash-web/static/gushan-live.js";

const route = "鼓山區-三-1", date = "2026-12-04", plate = "KEF-5687";
const stops = JSON.parse(readFileSync(new URL("../data/snapshots/kaohsiung-gushan-stop-schedule.json", import.meta.url))).records
  .filter(row => row.route_id === route).sort((a, b) => a.sequence - b.sequence);
const time = minute => Date.parse(date + "T16:" + String(minute).padStart(2, "0") + ":00+08:00");
const selected = {stop:stops[8], routeStops:stops, stream:"garbage", allowedRoutes:[route], date,
  arrivals:{min_interval_seconds:600}, gps:{min_interval_seconds:60}};
const assigned = stops.map(r => ({area:r.district, village:r.village, area_name:r.responsibility, trips_name:r.run, caption:r.addr,
  task:"垃圾", car_licence:plate, today_s:r.time, today_e:r.end_time, estime_s:r.time, estime_e:r.end_time}));
// Published GPS positions, timestamps and location labels from the Friday service. The city
// assigned this plate to each of the nine garbage stops in its 16:03 download.
const street = "高雄市鼓山區 九如四路";
const samples = [
  [7,22.65797,120.27913,"光榮里 九如四路1400號前"],
  [8,22.65845,120.27907,street],
  [9,22.66081,120.28063,street],
  [10,22.66236,120.28174,street],
  [11,22.66375,120.28286,"前峰里 九如四路口1339巷口(九如四路1337號)"],
].map(([minute,lat,lon,address]) => ({id:plate,route:"4081435892",when:time(minute),lat,lon,address}));
function replay(fixes, rows = assigned, selection = selected, now = fixes.at(-1).when + 17000) {
  const city = {status:"ok", received:now, started:now - 500,
    rows:indexGushanEstimates({success:true,errorCode:0,data:rows},selection.allowedRoutes)};
  return gushanView(selection,city,{status:"ok",rows:fixes.slice(-1)},fixes,now);
}

test("Gushan’s three street reports after its uniquely matched first stop retain only the reported GPS position", () => {
  for (let end = 2; end <= 4; end++) {
    const view = replay(samples.slice(0, end));
    assert.deepEqual(view.vehicle, samples[end - 1]);
    assert.equal(view.previousStop, stops[0].addr);
    assert.equal(view.progress, null);
    assert.equal(view.prediction, undefined);
  }
  // At 16:11 the reading is within range of both stops 2 and 6 and explicitly names stop 6.
  assert.equal(replay(samples).vehicle, null);
  assert.equal(replay(samples).progress, null);
});

test("street-only fixes require an unbroken, uniquely assigned approach on the reviewed garbage route", () => {
  const [first, a, b, c] = samples;
  const overlap = {...assigned[0],area:"前鎮區",trips_name:"5"};
  const recycling = assigned.map(x=>({...x,task:"資收"}));
  const other = "鼓山區-三-2", otherStops = stops.map(r=>({...r,run:"2",route_id:other}));
  const quarantined = [
    replay([a,b]),  // No observed start at a stop
    replay([{...first,address:stops[5].village + " " + stops[5].addr},a]),  // Origin caption contradicts geometry
    replay([first,a],[]),
    replay([first,a],[...assigned,overlap]),
    replay([first,a],assigned.slice(0,-1)),
    replay([first,a],recycling,{...selected,stream:"recycling"}),
    replay([first,a],assigned.map(r=>({...r,trips_name:"2"})),{...selected,allowedRoutes:[other],stop:otherStops[8],routeStops:otherStops}),
    replay([first,{...a,address:"高雄市鼓山區 內惟路"}]),
    replay([first,{...a,address:""}]),
    replay([first,{...a,address:stops[5].addr}]),
    replay([first,{...a,lat:22.6593,lon:120.2785}]),  // Leaves the direct vicinity despite the street label
    replay([first,{...a,when:first.when+1000}]),  // Implausible speed
    replay([first,a,b,{...a,when:c.when}]),  // Reverses toward stop 1
    replay([first,a,b,{...c,when:c.when+1000}]),  // Three-minute horizon from last stop fix
    replay([first,c]),  // Gap exceeds the consecutive-fix limit
    replay([first,{...a,route:"other unit"}]),
    replay([first,{...a,id:"other plate"},b]),
    replay([{...first,route:""},{...a,route:""}]),
    replay([first,a],assigned,selected,a.when+121000),  // Newest fix stale
    replay([{...first,lat:stops[2].lat,lon:stops[2].lon,when:time(6)},first,a]), // Prior reverse anchor
  ];
  for (const result of quarantined) {
    assert.equal(result.vehicle,null);
    assert.equal(result.progress,null);
    assert.equal(result.previousStop,undefined);
  }
});

test("a later delivery correcting the same GPS timestamp clears street evidence", () => {
  const observe = gushanObservationHistory(), [first, following] = samples;
  const city = {status:"ok", rows:indexGushanEstimates({success:true,errorCode:0,data:assigned},[route])};
  const receive = row => observe(selected, city, {status:"ok",rows:[row]}, row.when + 17000);
  assert.equal(receive(first).length,1);
  assert.equal(receive(following).length,2);
  assert.deepEqual(receive({...following,address:"高雄市鼓山區 內惟路"}),[]);
  assert.deepEqual(receive(following),[]);
});
