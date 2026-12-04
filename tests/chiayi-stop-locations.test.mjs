import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {resolveHomePosition} from "../crates/trash-web/static/location-boundaries.js";
import {houseReferenceNote, walkingDirections} from "../crates/trash-web/static/stop-schedules.js";

test("Chiayi preserves explicitly reviewed house sides and rejects compound or unknown qualifiers", () => {
  const labels = ["興美六路２１６號(定點5分鐘)", "北社尾路570號（週一、五）",
    "民生南路510巷18弄", "義教西路5號→59號", "紅毛碑3鄰126-136號（周一、週四、週六）",
    "健康三路65號對面(羽球館)", "健康十五街80號前", "湖美五街與健康三路55號", "文雅街303號至333號", "11號",
    "健康三路65號對面(側門)", "健康三路65號旁對面", "健康十三路169、171號(全聯對面)停5分鐘", "健康十三路102號斜對面",
    "健康八街202號旁", "文雅街217號大樓前(定點)", "博東路17號(國寶大樓大門前)", "興美八街39號至48號對面"];
  const results = JSON.parse(execFileSync("python3", ["-c", `
import importlib.util,io,json,sys
spec=importlib.util.spec_from_file_location("locations", "scripts/build-chiayi-stop-locations.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
register = """省市縣市代碼,鄉鎮市區代碼,村里,街路段,地區,巷,弄,號,橫座標,縱座標
10020,1002001,甲里,甲路,,,,1號,1,2
10020,1002002,乙里,甲路,,,,1號,3,4
10020,1002001,甲里,甲路,,,,2號,5,6"""
assert set(m.unique_houses(io.StringIO(register), {"甲路1號", "甲路2號"})) == {"甲路2號"}
print(json.dumps([m.house_reference(label) for label in json.load(sys.stdin)]))
`], {input: JSON.stringify(labels), encoding: "utf8"}));
  assert.deepEqual(results, [["興美六路216號", null], ["北社尾路570號", null], null, null, null,
    ["健康三路65號", "opposite"], ["健康十五街80號", "in_front"], null, null, null, null, null, null,
    ["健康十三路102號", "diagonally_opposite"], ["健康八街202號", "beside"], ["文雅街217號", "in_front"], null, null]);
});

test("every Chiayi reference pin is inside its source district and joins to its complete original label", async () => {
  const json = async path => JSON.parse(await readFile(path, "utf8"));
  const {points, catalog} = await json("data/stop-locations/chiayi-city.json");
  const {records} = await json("data/snapshots/chiayi-city-reviewed-stop-schedule.json");
  const boundaries = await json("crates/trash-web/static/location-boundaries.json");
  const used = new Set();
  const offsetVisits = [];
  for (const row of records) {
    if (row.point_basis === "road_intersection") continue;
    const point = points[row.addr];
    if (!point) {
      assert.equal(row.lat, null, row.id);
      assert.equal(row.lon, null, row.id);
      continue;
    }
    assert.notEqual(row.visit_kind, "segment", row.addr);
    const {lat, lon, district, village} = row;
    assert.deepEqual({lat, lon, district, village}, {lat:point.lat, lon:point.lon, district:point.district, village:point.village}, row.id);
    assert.deepEqual(row.house_reference, point.house_reference);
    const destination = new URL(walkingDirections(row, "嘉義市")).searchParams.get("destination");
    if (row.house_reference) {
      offsetVisits.push(row);
      assert.equal(destination, "嘉義市" + row.district + row.addr);
      assert.ok(row.addr.includes(row.house_reference.address));
      assert.ok(houseReferenceNote(row).includes(row.house_reference.address));
      assert.match(houseReferenceNote(row), /正對面|斜對面|旁邊|前方/);
    } else assert.equal(destination, row.lat + "," + row.lon);
    assert.equal(row.point_basis, "house_number");
    assert.equal(row.point_source_url, catalog);
    const location = resolveHomePosition(boundaries, lat, lon);
    assert.equal(location?.area, "chiayi-city");
    assert.equal(location.district, district);
    used.add(row.addr);
  }
  assert.deepEqual([...used].sort(), Object.keys(points).sort());
  assert.equal(used.size, 31);
  assert.equal(records.filter(r => r.point_basis === "house_number").length, 32);
  assert.equal(offsetVisits.length, 18);
  assert.ok(offsetVisits.every(r => r.route_id !== "II20027"));
  assert.ok(!("民生南路510巷18弄" in points));
});
