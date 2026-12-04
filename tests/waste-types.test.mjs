import assert from "node:assert/strict";
import test from "node:test";
import { state } from "../crates/trash-web/static/common.js";
import { wasteLabel, wasteText } from "../crates/trash-web/static/waste-types.js";

test("category names in both languages reuse the icon of the corresponding schedule stream", () => {
  for (const lang of ["en", "zh-Hant-TW"]) {
    state.lang = lang;
    for (const type of ["general", "food", "recycling", "bulky"]) {
      const markup = wasteLabel(type);
      const name = markup.replace(/<[^>]+>/g, "");
      assert.equal(wasteText(name), markup);
      assert.match(markup, /<svg aria-hidden="true"/);
    }
    assert.equal(wasteLabel("garbage"), wasteLabel("general"));
  }
});

test("instructions preserve original wording and safely mark each mentioned type", () => {
  const html = wasteText("Separate FOOD SCRAPS <&> 資源回收物、一般垃圾。");
  assert.deepEqual([...html.matchAll(/data-waste-type="([^"]+)"/g)].map(m => m[1]), ["food", "recycling", "general"]);
  assert.equal(html.replace(/<[^>]+>/g, ""), "Separate FOOD SCRAPS &lt;&amp;&gt; 資源回收物、一般垃圾。");
  assert.equal(wasteText("垃圾車 · trash truck"), "垃圾車 · trash truck");
  assert.deepEqual([...wasteText("不可回收物").matchAll(/data-waste-type="([^"]+)"/g)].map(m => m[1]), ["general"]);
});
