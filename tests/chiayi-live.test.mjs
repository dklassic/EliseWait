import assert from "node:assert/strict";
import {test} from "node:test";
import {chiayiObservation, chiayiVisit} from "../crates/trash-web/static/chiayi-live.js";

const date = "2026-12-04", clock = value => Date.parse(date + "T" + value + "+08:00");
const id = "moenv-II20027-1-b78f44597f76";
const source = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid=6731345156&ddsPageID=LINEINFO";
const stop = {id, time:"14:36", addr:"民生南路510巷18弄", locality:"嘉義市西區光路里", points:[[23.4598300,120.4427100]]};
const area = {id:"chiayi-city", chiayi_trip:{route_id:"II20027", route_label:"PM11016路線", plate:"KEH-0912", service:"16",
  source_url:source, reviewed:date, review_until:"2027-01-03", stops:[stop]}};
const row = {id, time:stop.time, addr:stop.addr, route:"PM11016路線", route_id:"II20027", source_url:source, days:{garbage:[1,2,4,5,6]}};
const eligible = chiayiVisit(area, row, date, "general");
const fix = {id:"KEH-0912", route:"16", address:"嘉義市西區 光路里", when:clock("14:34:41"), lat:23.459903, lon:120.442647};

test("Chiayi's first lane sighting combines the published trip and a unique recent city report", () => {
  assert.ok(eligible);
  const now = clock("14:38:51");
  assert.deepEqual(chiayiObservation(eligible, [fix], now), {vehicle:fix, nearStreet:row.addr});
  for (const updates of [{route:"17"}, {id:"substitute"}, {address:"嘉義市東區 光路里"},
    {when:clock("14:24:00")}, {when:now+1000}, {lat:23.51}]) {
    assert.equal(chiayiObservation(eligible, [{...fix, ...updates}], now), null);
  }
  assert.equal(chiayiObservation(eligible, [fix, {...fix, id:"another", route:"16"}], now), null);
  assert.equal(chiayiObservation(eligible, [fix], clock("14:42:41")), null);
  assert.equal(chiayiObservation(eligible, [fix], clock("15:20:00")), null);
  for (const updates of [{id:"another"}, {route:"PM11017路線"}, {time:"14:37"}, {source_url:"different"}, {addr:"other"}])
    assert.equal(chiayiVisit(area, {...row, ...updates}, date, "general"), null);
  assert.equal(chiayiVisit(area, row, date, "recycling"), null);
  assert.equal(chiayiVisit(area, row, "2026-12-06", "general"), null);
  assert.equal(chiayiVisit(area, row, "2027-01-04", "general"), null);
});
