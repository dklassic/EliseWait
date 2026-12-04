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
