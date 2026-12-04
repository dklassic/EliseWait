import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {tainanStopStatus} from "../crates/trash-web/static/pickup-services.js";
import {runBrowserAudit} from "./browser-harness.mjs";

const json = async path => JSON.parse(await readFile(path));
test("Tainan’s Friday stop links point to the city’s matching address and evening or afternoon timetable", async () => {
  const {areas} = await json("dist/data/guide.json");
  const area = areas.find(a => a.id === "tainan"), status = area.official_stop_status;
  const rows = (await json("dist/data/snapshots/tainan-stop-schedule.json")).records;
  const source = new Map(rows.map(r => [r.id,r]));
  assert.equal(status.stops.length,50);
  assert.deepEqual(status.stops.map(s => s.sequence),Array.from({length:50},(_,i)=>i+1));
  const cards = new Set();
  for (const ref of status.stops) {
    const row = source.get(ref.id), target = new URL(ref.url);
    assert.equal(target.origin+target.pathname,"https://clean.tnepb.gov.tw/index.aspx");
    assert.equal(target.searchParams.get("area"),"730");
    assert.equal(target.searchParams.get("weekday"),"5");
    assert.equal(target.searchParams.get("time"),row.time >= "18:00" ? "3" : "2");
    assert.equal(target.searchParams.get("type"),"1,2");
    assert.match(target.searchParams.get("seq"),/^\d+$/);
    const clean = s => s.normalize("NFKC").replace(/\s/g,"");
    assert.equal(clean(target.searchParams.get("keywordaddr")),clean(row.addr));
    cards.add(target.searchParams.get("seq"));
    assert.ok(tainanStopStatus(area,row,"general","2026-12-04","2026-12-04").includes("data-tainan-stop-status"));
    assert.equal(tainanStopStatus(area,row,"recycling","2026-12-04","2026-12-04"),"");
    assert.equal(tainanStopStatus(area,row,"general","2026-12-07","2026-12-07"),"");
    assert.equal(tainanStopStatus(area,{...row,addr:row.addr+"旁"},"general","2026-12-04","2026-12-04"),"");
  }
  assert.equal(cards.size,50);
  const report = (await json("dist/data/truck-coverage.json")).areas.find(a=>a.id==="tainan");
  assert.equal(report.official_stop_status_pages.length,50);
  assert.ok(report.official_stop_status_pages.every(v=>v.weekdays.join(",")==="5" && v.stream==="garbage"));
});
test("Tainan's selected Friday pickup offers the operator's stop-specific status", async () => {
  assert.deepEqual(await runBrowserAudit("tainan-stop-status-acceptance.mjs","#guide?area=taipei&lang=en"),{stop:"9778"});
});
