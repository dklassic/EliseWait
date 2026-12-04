import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {cleanbusRouteStatus} from "../crates/trash-web/static/pickup-services.js";

const json = path => JSON.parse(readFileSync(path, "utf8"));
const guide = json("dist/data/guide.json");
const dates = ["2026-12-07","2026-12-08","2026-12-09","2026-12-10","2026-12-11","2026-12-12","2026-12-13"];

test("the public route links identify the exact numbered pickup in the local and operator timetables", () => {
  const coverage = json("dist/data/truck-coverage.json");
  for (const [areaId, expected] of [["changhua",37],["nantou",68],["penghu",231]]) {
    const area = guide.areas.find(a => a.id === areaId);
    const rows = json("dist/data/snapshots/"+area.schedule_source+".json").records;
    const report = coverage.areas.find(a => a.id === areaId);
    assert.equal(report.cleanbus_route_status_pages.reduce((n,r) => n + r.visits, 0), expected);
    assert.equal(report.capabilities.city_estimate.visits, 0);
    for (const page of area.cleanbus_routes) {
      const pointer = new URL(page.url);
      assert.equal(pointer.origin + pointer.pathname,"https://www.bstruck.hinet.net/Page/prediction_timeWin.aspx");
      for (const id of page.visits) {
        const row = rows.find(r => r.id === id);
        const date = dates[row.days.garbage[0] - 1];
        const show = (visit,stream,now) => cleanbusRouteStatus(area,visit,stream,date,now);
        assert.ok(show(row,"general",date).includes(page.url.replace("&","&amp;")));
        assert.ok(show(row,"general",date).includes(row.addr));
        assert.equal(show(row,"recycling",date),"");
        assert.equal(show(row,"general","2026-12-04"),"");
        assert.equal(show({...row,id:"outside-scope"},"general",date),"");
      }
    }
  }
});
