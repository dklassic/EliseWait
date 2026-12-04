import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {ministryMaterialWindow, ministryStopCard} from "../crates/trash-web/static/ministry-stop.js";
import {runBrowserAudit} from "./browser-harness.mjs";

const json = async path => JSON.parse(await readFile(path));
test("a printed clock is restricted to the verified material and weekday", () => {
  const days = [1, 5];
  assert.deepEqual(ministryMaterialWindow({days,time:"17:40-17:45"},5), ["17:40","17:45"]);
  assert.deepEqual(ministryMaterialWindow({days,time:"星期一 16:10 星期五 18:09"},5), ["18:09","18:09"]);
  for (const note of ["", "定點回收", "17:45~17:40", "星期一 16:10", "星期五 16:10 星期五 17:10", "星期五 16:10 場站"]) {
    assert.equal(ministryMaterialWindow({days,time:note},5), null, note);
  }
  assert.equal(ministryMaterialWindow({days,time:"16:10"},2), null);
  assert.equal(ministryStopCard("1?next=2"), "");
});
test("each reviewed diagram and native crosswalk is traceable to its stop in the current release", async () => {
  const source = await json("data/collection-route-stop-cards.json");
  const report = await json("dist/data/truck-coverage.json");
  const guide = await json("dist/data/guide.json");
  let cards = 0, materials = 0, matches = 0;
  for (const area of guide.areas) {
    const rows = await json("dist/data/snapshots/ministry-routes-" + area.id + ".json");
    const snapshots = await json("dist/data/snapshots/" + area.schedule_source + ".json");
    const byId = new Map(snapshots.records.map(row => [row.id, row]));
    const expected = new Map(Object.entries(area.ministry_stop_card_ids || {}));
    const found = new Map();
    const reviewed = rows.filter(r => r[6]?.length);
    assert.ok(reviewed.length);
    for (const [, , code, , diagram, , sites] of reviewed) {
      const official = source.routes[diagram];
      assert.equal(official.code, code);
      assert.equal(official.area, area.name_zh);
      assert.deepEqual(sites.map(c=>c.slice(0,4)), official.stops);
      for (const [seq, address, at, card, entry = {}] of sites) {
        cards++;
        if (entry.materials) {
          assert.deepEqual(entry.materials, official.details[card].materials);
          materials++;
        }
        if (entry.variants) {
          assert.ok(entry.prefer_local && entry.variants.length > 1);
          for (const variant of entry.variants) {
            const row = byId.get(variant.id);
            assert.equal(row.addr,address);
            assert.equal(row.sequence,seq);
            assert.equal(variant.time,row.time_basis === "superseded" ? "" : row.time);
          }
        }
        if (entry.local) {
          const row = byId.get(entry.local);
          assert.equal(row.addr, address);
          assert.equal(row.sequence, seq);
          if (!entry.prefer_local) assert.equal(row.time, at);
          if (expected.get(row.id) === card) found.set(row.id,card);
        }
      }
    }
    assert.deepEqual(found,expected);
    matches += found.size;
  }
  assert.equal(cards,report.totals.ministry_published_stop_cards);
  assert.equal(matches,report.totals.ministry_stop_card_previews);
  assert.ok(materials>=22 && cards>=1144);
});
test("find a Ministry stop by address, switch service days, follow its route and prefer a revised local timetable", async () => {
  const result = await runBrowserAudit("ministry-stop-acceptance.mjs", "#trucks?area=hsinchu-county&district=竹北市&date=2026-12-11&lang=en");
  assert.equal(result.checked,22);
});
