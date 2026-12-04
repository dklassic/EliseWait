import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {resolveHomePosition} from "../crates/trash-web/static/location-boundaries.js";

test("Chiayi matches an individual published address and only removes printed operational notes", () => {
  const labels = ["興美六路２１６號(定點5分鐘)", "北社尾路570號（週一、五）",
    "民生南路510巷18弄", "義教西路5號→59號", "紅毛碑3鄰126-136號（周一、週四、週六）",
    "健康三路65號對面(羽球館)", "健康十五街80號前", "湖美五街與健康三路55號", "文雅街303號至333號", "11號"];
  const results = JSON.parse(execFileSync("python3", ["-c", `
import importlib.util,json,sys
spec=importlib.util.spec_from_file_location("locations", "scripts/build-chiayi-stop-locations.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
print(json.dumps([m.stop_key(label) for label in json.load(sys.stdin)]))
`], {input: JSON.stringify(labels), encoding: "utf8"}));
  assert.deepEqual(results, ["興美六路216號", "北社尾路570號", ...Array(8).fill(null)]);
});

test("every Chiayi reference pin is inside its source district and joins to its complete original label", async () => {
  const json = async path => JSON.parse(await readFile(path, "utf8"));
  const {points, catalog} = await json("data/stop-locations/chiayi-city.json");
  const {records} = await json("data/snapshots/chiayi-city-reviewed-stop-schedule.json");
  const boundaries = await json("crates/trash-web/static/location-boundaries.json");
  const used = new Set();
  for (const row of records) {
    const point = points[row.addr];
    if (!point) {
      assert.equal(row.lat, null, row.id);
      assert.equal(row.lon, null, row.id);
      continue;
    }
    assert.notEqual(row.visit_kind, "segment", row.addr);
    const {lat, lon, district, village} = row;
    assert.deepEqual({lat, lon, district, village}, point, row.id);
    assert.equal(row.point_basis, "house_number");
    assert.equal(row.point_source_url, catalog);
    const location = resolveHomePosition(boundaries, lat, lon);
    assert.equal(location?.area, "chiayi-city");
    assert.equal(location.district, district);
    used.add(row.addr);
  }
  assert.deepEqual([...used].sort(), Object.keys(points).sort());
  assert.ok(!("民生南路510巷18弄" in points));
});
