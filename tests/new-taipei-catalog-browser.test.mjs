import test from "node:test";
import {readFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {runBrowserAudit} from "./browser-harness.mjs";

test("New Taipei entries are searchable nationwide with the selected city's instructions online and offline", async () => {
  let offline = false;
  const report = await runBrowserAudit("new-taipei-catalog-acceptance.mjs",
    "#guide?area=new-taipei&lang=zh-Hant-TW&query=檯燈", (_req, res, path) => {
      if (path === "/__offline") {
        offline = true;
        res.end("ok");
        return true;
      }
      if (offline) {
        res.writeHead(503);
        res.end();
        return true;
      }
      return false;
    });
  const snapshot = JSON.parse(await readFile(new URL("../data/snapshots/new-taipei-recycling-items.json", import.meta.url)));
  const {published, pending, excluded} = report.coverage;
  const currentExclusions = Object.keys(excluded).filter(name => snapshot.records.some(row => row.name === name));
  assert.deepEqual([...published,...pending,...currentExclusions].sort(), snapshot.records.map(r => r.name).sort());
  assert.equal(report.offline, true);
});
