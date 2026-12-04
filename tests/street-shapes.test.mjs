import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {publishedStreetGeometry, publishedStreetShape} from "../crates/trash-web/static/stop-preview.js";
import {streetPathCoverage} from "../scripts/build-truck-coverage.mjs";
import {runBrowserAudit} from "./browser-harness.mjs";

const read = file => JSON.parse(readFileSync(file));
const sample = "tests/fixtures/municipal-visits-new-taipei";
const schedule = sample + ".schedule.json";
const source = "new-taipei-stop-schedule";
const area = {id:"new-taipei", schedule_source:source};
// Fictional path used exclusively in temporary test outputs. No production geometry ships with these tests.
const shape = {version:1, area:area.id, evidence_kind:"public_sample", route:"234078", run:"", stream:"garbage",
  schedule_source:source, schedule_sha256:read(sample + ".json").runs[0].schedule_sha256,
  valid_from:"2026-12-04", valid_through:"2026-12-11", weekdays:[5],
  source_url:"https://municipal.example.invalid/route", license_url:"https://municipal.example.invalid/terms",
  attribution:"Fixture operator", geometry:{type:"MultiLineString", coordinates:[
    [[121.524,25.004], [121.5238,25.0036], [121.5243,25.0036]], [[121.527,25.0049], [121.528,25.0049]],
  ]}};
function cleanFiles(t) {
  const dir = mkdtempSync(join(tmpdir(), "street-shape-test-"));
  t.after(() => rmSync(dir, {force:true, recursive:true}));
  return dir;
}
function importShape(dir, publication) {
  const packet = read(sample + ".json");
  packet.runs[0].street_shape = publication;
  const file = join(dir, "packet.json");
  writeFileSync(file, JSON.stringify(packet));
  return spawnSync("python3", ["scripts/import-operator-visits.py", file, "--schedule", schedule, "--out", join(dir, "private")],
    {encoding:"utf8"});
}
function publish(dir, candidates) {
  const root = join(dir, "reviewed"), snapshots = join(dir, "snapshots");
  mkdirSync(root, {recursive:true}); mkdirSync(snapshots, {recursive:true});
  cpSync(schedule, join(snapshots, source + ".json"));
  candidates.forEach((record,i) => writeFileSync(join(root, i + ".json"), JSON.stringify(record)));
  return spawnSync("python3", ["-c", `
from pathlib import Path
import sys,json
sys.path.insert(0, "scripts")
from street_shapes import bundle_shapes
bundle_shapes(Path(sys.argv[1]),Path(sys.argv[2]),[json.loads(sys.argv[3])])
`, root, snapshots, JSON.stringify(area)], {encoding:"utf8"});
}
test("a reviewed operator path survives export, scope selection and multi-part GeoJSON release", t => {
  const dir = cleanFiles(t), result = importShape(dir, shape);
  assert.equal(result.status, 0, result.stderr);
  const artifact = read(join(dir,"private", read(join(dir,"private/manifest.json")).runs[0].street_shape));
  assert.deepEqual(artifact, shape);
  const compiled = publish(dir, [artifact]);
  assert.equal(compiled.status, 0, compiled.stderr);
  const snap = read(join(dir,"snapshots",source + ".json")), stop = snap.records[0];
  const entry = publishedStreetShape(snap, area, stop, "general", "2026-12-11");
  assert.ok(entry?.asset.match(/^street-shape-[0-9a-f]{64}$/));
  const asset = read(join(dir, "snapshots", entry.asset + ".json"));
  assert.deepEqual(publishedStreetGeometry(entry, asset), shape.geometry);
  const coverage = streetPathCoverage(snap.street_shapes, ["2026-12-10","2026-12-11"]);
  assert.deepEqual([coverage.variants, coverage.variants_in_period, coverage.scopes[0].route], [1,1,shape.route]);
  assert.equal(streetPathCoverage(snap.street_shapes, ["2026-12-18"]).variants_in_period, 0);
  assert.deepEqual(streetPathCoverage([], ["2026-12-11"]), {variants:0,variants_in_period:0,scopes:[]});
  for (const [row,stream,date] of [[{...stop,run:"early"},"general","2026-12-11"],
    [{...stop,route_id:"other"},"general","2026-12-11"], [stop,"recycling","2026-12-11"],
    [stop,"general","2026-12-10"],[stop,"general","2026-12-18"]])
    assert.equal(publishedStreetShape(snap, area, row, stream, date), null);
  assert.equal(publishedStreetShape({...snap,street_shape_schedule_sha256:"f".repeat(64)}, area, stop,"general","2026-12-11"), null);
  assert.equal(publishedStreetShape({...snap,street_shapes:[entry,entry]}, area, stop,"general","2026-12-11"), null);
  assert.equal(publishedStreetGeometry(entry,{...asset,run:"other"}), null);
  assert.equal(publishedStreetGeometry(entry,{...asset,schedule_sha256:"f".repeat(64)}), null);
});
test("import rejects wrong run, timetable, material, dates, missing publication and invalid coordinates", t => {
  for (const invalid of [{route:"000000"},{run:"unrelated"},{stream:"food"},{schedule_sha256:"f".repeat(64)},
    {source_url:""},{license_url:""},{valid_from:"2026-12-18",valid_through:"2026-12-25"},
    {geometry:{type:"MultiLineString",coordinates:[[[25,121],[26,121]]]}}]) {
    const result = importShape(cleanFiles(t), {...shape, ...invalid});
    assert.notEqual(result.status, 0, JSON.stringify(invalid));
  }
});
test("release rejects synthetic, expired-revision, ambiguous and unbound street paths", t => {
  for (const candidates of [[{...shape,evidence_kind:"synthetic"}],[{...shape,schedule_sha256:"e".repeat(64)}],
    [shape,shape],[{...shape,area:"kaohsiung"}],[{...shape,source_url:""}],[{...shape,route:"000000"}],
    [{...shape,geometry:{type:"LineString",coordinates:[[121,25],[121,25]]}}]]) {
    const result = publish(cleanFiles(t), candidates);
    assert.notEqual(result.status,0,JSON.stringify(candidates));
  }
  assert.equal(publish(cleanFiles(t), [shape,{...shape,valid_from:"2026-12-18",valid_through:"2026-12-25"}]).status,0);
});
test("the resident preview loads a published path only on its applicable visit and retains it offline", async t => {
  const dir = cleanFiles(t);
  const built = publish(dir, [shape]);
  assert.equal(built.status,0,built.stderr);
  const snapshots = join(dir,"snapshots"), snap = read(join(snapshots, source + ".json"));
  const path = snap.street_shapes[0].asset + ".json";
  let shapeReads = 0, pending;
  const observed = await runBrowserAudit("street-shape-acceptance.mjs", "#guide?area=taipei&lang=en", (req,res,url) => {
    if (url === "/__shape-pending") {
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(!!pending)); return true;
    }
    if (url === "/__shape-release") {
      pending.writeHead(200,{"Content-Type":"application/json"}).end(readFileSync(join(snapshots,path)));
      pending = null;
      res.writeHead(200).end(); return true;
    }
    if (url === "/data/snapshots/" + source + ".json") {
      res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(snap)); return true;
    }
    if (url === "/data/snapshots/" + path) {
      shapeReads++;
      if (shapeReads > 1) res.writeHead(503).end();
      else pending = res;
      return true;
    }
    return false;
  });
  assert.equal(shapeReads,1);
  assert.deepEqual(observed,{parts:[3,2],servedOffline:true});
});
