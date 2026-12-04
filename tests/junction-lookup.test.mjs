import assert from "node:assert/strict";
import test from "node:test";
import {junctionStreets, ministryJunction} from "../crates/trash-web/static/junction-lookup.js";
import {runBrowserAudit} from "./browser-harness.mjs";

const parse = (addr, fields) => junctionStreets({addr, district:"鼓山區", ...fields}, "kaohsiung");
test("only complete junction descriptions can be looked up", () => {
  assert.deepEqual(parse("裕誠路、南屏路口"), ["裕誠路","南屏路"]);
  assert.deepEqual(parse("榮民路新中北路口"), ["榮民路","新中北路"]);
  assert.deepEqual(parse("中山路與民生街路口"), ["中山路","民生街"]);
  assert.deepEqual(parse("興仁路1段58巷口"), ["興仁路一段","興仁路一段58巷"]);
  for (const addr of ["和睦路93號路口","多福路右轉瑚璉路口","民族路至民生路口","中山路口",
    "共和路、垂楊路口至南門圓環路口","中山路與中山路口","中山路與民生街與復興路口","中山路10號對面"]) assert.equal(parse(addr), null, addr);
  for (const fields of [{lat:22}, {lon:120}, {visit_kind:"segment"}, {visit_kind:"locality"}, {district:""}, {time_basis:"superseded"}])
    assert.equal(parse("裕誠路、南屏路口", fields), null);
});

test("Ministry-only junctions retain the published district and defer to local previews", () => {
  const area={id:"hsinchu-city",name_zh:"新竹市"}, card=[2,"光復路一段268巷口","18:12","123"];
  assert.deepEqual(ministryJunction(area,"新竹市環保局",card),{district:"",streets:["光復路一段","光復路一段268巷"]});
  assert.equal(ministryJunction(area,"東區",card).district,"東區");
  for (const info of [{local:"a"},{variants:[{id:"b"}]},{prefer_local:true}]) assert.equal(ministryJunction(area,"東區",[...card,info]),null);
});

test("a resident can locate a unique junction, retry an outage, and leave an outstanding request", async () => {
  const result = await runBrowserAudit("junction-lookup-acceptance.mjs", "#guide?area=kaohsiung&lang=en");
  assert.equal(result.verified, true);
});
