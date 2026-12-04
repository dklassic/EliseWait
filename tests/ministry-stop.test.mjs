import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile, readdir} from "node:fs/promises";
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
  const files = new Set(await readdir("data/collection-route-diagrams"));
  const report = await json("dist/data/truck-coverage.json");
  const guide = await json("dist/data/guide.json");
  let cards = 0, materials = 0, matches = 0, withWeekdays = 0, diagrams = 0;
  for (const area of guide.areas) {
    const filename = area.id + ".json";
    const shard = files.has(filename) ? await json("data/collection-route-diagrams/" + filename) : {routes:{}};
    const rows = await json("dist/data/snapshots/ministry-routes-" + area.id + ".json");
    const snapshots = await json("dist/data/snapshots/" + area.schedule_source + ".json");
    const byId = new Map(snapshots.records.map(row => [row.id, row]));
    const expected = new Map(Object.entries(area.ministry_stop_card_ids || {}));
    const found = new Map();
    const reviewed = rows.filter(r => r[6]?.length && !r[9]);
    assert.ok(reviewed.length);
    const coverage = report.areas.find(r => r.id === area.id).ministry_diagrams;
    const checked = rows.filter(r => Array.isArray(r[6]) && !r[9]);
    assert.equal(coverage.routes_checked,checked.length);
    assert.equal(coverage.routes_with_stops,reviewed.length);
    assert.equal(Object.values(coverage.routes_without_stops).reduce((n,v)=>n+v,0), checked.length - reviewed.length);
    diagrams += checked.length;
    for (const [district, , code, , diagram, , sites, date] of reviewed) {
      const official = shard.routes[diagram] || source.routes[diagram];
      assert.equal(date, official.checked || source.reviewed);
      assert.equal(official.code, code);
      assert.equal(official.area, area.name_zh);
      assert.deepEqual(sites.map(c=>c.slice(0,4)), official.stops);
      for (const [seq, address, at, card, entry = {}] of sites) {
        cards++;
        if (entry.materials) {
          assert.deepEqual(entry.materials, source.routes[diagram].details[card].materials);
          materials++;
        }
        if (entry.material_days) {
          assert.equal(entry.materials,undefined);
          assert.ok(!entry.prefer_local && !entry.variants);
          const url = new URL(entry.material_days.source);
          assert.equal(url.hostname,"hwms.moenv.gov.tw");
          assert.equal(url.searchParams.get("dbid"),diagram);
          assert.equal(url.searchParams.get("ddsPageID"),"LINEINFO");
          assert.match(entry.material_days.checked,/^\d{4}-\d{2}-\d{2}$/);
          assert.deepEqual(Object.keys(entry.material_days.days).sort(),["food","general","recycling"]);
          for (const days of Object.values(entry.material_days.days)) {
            assert.ok(days.every(d=>Number.isInteger(d) && d>=1 && d<=7));
          }
          assert.ok(district);
          withWeekdays++;
        }
        function checkLocalVisit(row) {
          if (row.addr === address && row.sequence === seq) return;
          const digest = createHash("sha256").update(address).digest("hex").slice(0,12);
          const original = byId.get("moenv-" + code + "-" + seq + "-" + digest);
          assert.ok(entry.prefer_local && original, "A revised visit requires its original Ministry identity");
          assert.equal(new URL(original.source_url).searchParams.get("dbid"),diagram);
          assert.equal(new URL(row.source_url).searchParams.get("dbid"),diagram);
          assert.equal(row.addr,original.addr);
          assert.equal(row.sequence,original.sequence);
        }
        if (entry.variants) {
          assert.ok(entry.prefer_local && entry.variants.length > 1);
          for (const variant of entry.variants) {
            const row = byId.get(variant.id);
            checkLocalVisit(row);
            assert.equal(variant.time,row.time_basis === "superseded" ? "" : row.time);
          }
        }
        if (entry.local) {
          const row = byId.get(entry.local);
          checkLocalVisit(row);
          if (!entry.prefer_local) assert.equal(row.time, at);
          assert.equal(entry.service_year, row.service_year);
          assert.equal(entry.visit_kind, ["segment", "locality"].includes(row.visit_kind) ? row.visit_kind : undefined);
          assert.equal(entry.route_order_known, row.route_order_known === false ? false : undefined);
          if (Object.values(row.days_correction || {}).some(change=>change.unconfirmed_days?.length))
            assert.ok(entry.prefer_local, "Disputed weekdays require the reviewed local timetable");
          if (expected.get(row.id) === card) found.set(row.id,card);
        }
      }
    }
    assert.deepEqual(found,expected);
    matches += found.size;
  }
  assert.equal(cards,report.totals.ministry_published_stop_cards);
  assert.equal(diagrams,report.totals.ministry_diagrams_checked);
  assert.equal(withWeekdays,report.totals.ministry_stops_with_route_weekdays);
  assert.equal(materials,report.totals.ministry_stops_with_individual_timetables);
  assert.equal(matches,report.totals.ministry_stop_card_previews);
  assert.ok(materials>=22 && cards>=1144);
});
test("table-only previews preserve printed identities, weekdays and page coverage", async () => {
  const report = await json("dist/data/truck-coverage.json");
  let count = 0;
  for (const area of report.areas) {
    const rows = await json("dist/data/snapshots/ministry-routes-" + area.id + ".json");
    const tables = await json("data/collection-route-weekdays/" + area.id + ".json");
    const used = rows.filter(row => row[9]);
    assert.equal(used.length,area.ministry_route_tables.routes);
    for (const row of used) {
      const source = tables.routes[row[4]];
      assert.equal(row[7],source.checked);
      assert.deepEqual(row[9],{pages:Object.keys(source.pages).length,total_pages:source.total_pages});
      const references = new Map(source.rows.map(r => [r[0],r]));
      for (const [seq,addr,time,id,info] of row[6]) {
        const published = references.get(seq);
        assert.deepEqual(published.slice(0,3),[seq,addr,time]);
        assert.equal(id,"row-" + seq + "-" + createHash("sha256").update(addr).digest("hex").slice(0,12));
        assert.ok(!addr.includes("清潔隊出發"));
        if (info?.material_days) {
          assert.deepEqual(info.material_days.days,{general:published[3],food:published[4],recycling:published[5]});
          assert.equal(info.material_days.checked,source.checked);
        }
        count++;
      }
    }
  }
  assert.equal(count,report.totals.ministry_table_stops);
});
test("find a Ministry stop by address, switch service days, follow its route and prefer a revised local timetable", async () => {
  const result = await runBrowserAudit("ministry-stop-acceptance.mjs", "#trucks?area=hsinchu-county&district=竹北市&date=2026-12-11&lang=en");
  assert.equal(result.checked,22);
});

test("Tanzi's two 07:00 stops with number one retain distinct source cards and confirmed material weekdays", async () => {
  const routes = await json("dist/data/snapshots/ministry-routes-taichung.json");
  const route = routes.find(row => row[4] === "6471458585");
  assert.deepEqual(route[10], [1]);
  const first = route[6].filter(row => row[0] === 1);
  assert.deepEqual(first.map(row => [row[1], row[2], row[3]]), [
    ["臺中市潭子區興華一路243號對面", "07:00", "7652655465"],
    ["臺中市潭子區潭興路二段332巷30弄2-1號(石牌公園旁公墓)", "07:00", "7752655158"],
  ]);
  for (const stop of first) {
    const review = stop[4].material_days;
    assert.equal(new URL(review.source).searchParams.get("dbid"), route[4]);
    for (const stream of ["general", "food", "recycling"]) assert.deepEqual(review.days[stream], [1, 2, 4, 5, 6]);
  }
});

test("Ligang's individually matched repeated-number cards preserve the published absence of food collection", async () => {
  const routes = await json("dist/data/snapshots/ministry-routes-pingtung.json");
  const route = routes.find(row => row[4] === "6091476127");
  assert.deepEqual(route[10], [3]);
  assert.equal(route[6].length, 15);
  const third = route[6].filter(row => row[0] === 3);
  assert.equal(new Set(third.map(row => row[3])).size, 2);
  for (const stop of route[6]) {
    const days = stop[4]?.material_days?.days;
    assert.ok(days.general.length && days.recycling.length);
    assert.deepEqual(days.food, []);
  }
});
