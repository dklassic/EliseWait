import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

const json = async path => JSON.parse(await readFile(path, "utf8"));
test("every published timetable has its own link and stays in its source municipality", async () => {
  const original = await json("data/collection-route-directory.json");
  const report = await json("dist/data/truck-coverage.json");
  const ids = new Set();
  assert.equal(report.areas.length, 22);
  for (const area of report.areas) {
    const rows = await json("dist/data/snapshots/ministry-routes-" + area.id + ".json");
    assert.deepEqual(rows.map(row => row.slice(0,5)), original.areas[area.id]);
    assert.equal(rows.length, area.ministry_route_entries);
    for (const [, , , , id, urls] of rows) {
      assert.ok(!ids.has(id));
      ids.add(id);
      if (urls) assert.ok(urls.every(link => new URL(link).searchParams.get("dbid") === id));
    }
  }
  const reusedCode = original.areas.changhua.filter(row => row[0] === "秀水鄉" && row[2] === "N50410011");
  assert.ok(new Set(reusedCode.map(row => row[4])).size >= 2);
  assert.equal(ids.size, original.pages.reduce((n, page) => n + page.entries, 0));
  assert.equal(ids.size, report.totals.ministry_route_entries);
  assert.equal(original.published, report.ministry_route_directory.published);
});

test("a resident can find additional routes, retry a failed index and preview a matched visit", async () => {
  let requests = 0;
  const audit = await runBrowserAudit("route-directory-acceptance.mjs", "#trucks?area=hsinchu-county&lang=en&district=竹北市&date=2026-12-07", (req,res,path) => {
    if (path !== "/data/snapshots/ministry-routes-hsinchu-county.json" || ++requests !== 1) return false;
    res.writeHead(503).end();
    return true;
  });
  assert.ok(audit.ok);
});

test("a city-sized offline directory finds a stop outside the first route page", async () => {
  const rows = Array.from({length:32}, (_, r) => {
    const cards = Array.from({length:80}, (_, i) => {
      const address = r >= 30 && i === 49 ? "臺光路50號" : `測試街${r + 1}巷${i + 1}號`;
      const card = [i + 1, address, "19:30", String(1000000 + r * 1000 + i + 1)];
      if (r === 31 && (i === 50 || i === 51)) {
        card.push({material_days:{
          source:"https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid=990031",
          checked:"2026-11-30", days:{general:[1,2,3,4,5,6,7], food:[], recycling:[1]}},
          ...(i === 51 ? {variants:[{id:"local-test-stop",time:"19:45"}]} : {})});
      }
      return card;
    });
    return ["竹北市", "沿線清運(不落地)", "QA" + (r + 1), "Test route " + (r + 1),
      String(990000 + r), null, cards, "2026-12-03"];
  });
  for (const [index, reason] of ["no_published_stops", "no_resident_stops", "restricted_service", "ambiguous_stop_identity", "conflicting_route_name", "empty_publisher_record"].entries()) {
    rows.push(["竹北市", "定點清運", "EMPTY" + index, "Empty route", String(980000 + index), null, [], "2026-12-03", reason]);
  }
  let offline = false;
  const audit = await runBrowserAudit("ministry-directory-scale-acceptance.mjs",
    "#trucks?area=hsinchu-county&lang=en&district=竹北市&stream=recycling&date=2026-12-11",
    (req,res,path) => {
      if (path === "/__ministry_offline") { offline = true; res.writeHead(200).end(); return true; }
      if (offline) { res.writeHead(503).end(); return true; }
      if (path !== "/data/snapshots/ministry-routes-hsinchu-county.json") return false;
      res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify(rows));
      return true;
    });
  assert.equal(audit.selected, "ministry-990031-1031050");
});

test("repeated published numbers preserve card identity in both languages and never imply stop order", async () => {
  // The three distinct public Yanchao stop cards share the diagram's printed #21.
  const diagram = ["燕巢區", "沿線清運(不落地)", "E82420001", "第一責任區", "6971473739", null, [
    [21,"燕北街32號","16:35","7450419580"], [21,"燕平街25號","16:35","7350419592"],
    [21,"後角巷13號(葫蘆邨)","16:35","7250419609"]], "2026-12-04", null, null, [21]];
  const indistinct = ["燕巢區", "", "TEST", "共用站點", "9990001", null, [
    [21,"共用地點","15:15","900001"], [21,"共用地點","16:15","900002"]], "2026-12-04", null, null, [21]];
  for (const lang of ["en", "zh-Hant-TW"]) {
    const result = await runBrowserAudit("ministry-repeated-numbers-acceptance.mjs",
      "#trucks?area=kaohsiung&district=燕巢區&date=2026-12-11&lang=" + lang, (req,res,path) => {
        if (path !== "/data/snapshots/ministry-routes-kaohsiung.json") return false;
        res.writeHead(200, {"Content-Type":"application/json"}).end(JSON.stringify([diagram,indistinct]));
        return true;
      });
    assert.equal(result.lang,lang);
  }
});
