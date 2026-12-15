import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {icon} from "../crates/trash-web/static/common.js";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const css = read("crates/trash-web/static/style.css");
const swift = read("apps/ios/Sources/WasteText.swift");
const kotlin = read("apps/android/app/src/main/java/tw/elisewait/app/WasteText.kt");

function luminance(hex) {
  const rgb = hex.match(/../g).map(byte => parseInt(byte, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

for (const key of ["general", "recycling", "food", "bulky"]) {
  test(key + " uses web artwork and readable native light and dark pairs", () => {
    const path = icon(key).match(/<path d="([^"]+)"/)[1];
    assert.ok(read("apps/ios/Sources/Assets.xcassets/waste-" + key + ".imageset/glyph.svg").includes('d="' + path + '"'));
    assert.ok(read("apps/android/app/src/main/res/drawable/waste_" + key + ".xml").includes('android:pathData="' + path + '"'));
    const rule = css.split('[data-waste-type="' + key + '"] {')[1].split("}")[0];
    const expected = [...rule.matchAll(/#([0-9a-f]{6})/gi)].map(match => match[1].toUpperCase());
    const palette = [...kotlin.split("R.drawable.waste_" + key + ",")[1].split("\n")[0].matchAll(/Color\(0xFF(\w{6})\)/g)].map(match => match[1]);
    assert.equal(palette.length, 4);
    assert.deepEqual(palette.slice(0, 2), expected);
    for (const [offset, dark] of [[0, false], [2, true]]) {
      const pair = palette.slice(offset, offset + 2);
      assert.ok(swift.includes("case (." + key + ", " + dark + "): values = (0x" + pair.join(", 0x") + ")"));
      const [lo, hi] = pair.map(luminance).sort((a, b) => a - b);
      assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5);
    }
  });
}

test("native inline matchers follow the published aliases and JavaScript word boundaries", () => {
  const patterns = [...read("crates/trash-web/static/waste-types.js").matchAll(/^  (?:general|recycling|food|bulky): \/(.*)\/gi,/gm)];
  assert.equal(patterns.length, 4);
  for (const [, pattern] of patterns) {
    const portable = pattern.replace("\\b", "(?<![A-Za-z0-9_])").replace("\\b", "(?![A-Za-z0-9_])");
    assert.ok(swift.includes('#"(' + portable + ')"#'));
    assert.ok(kotlin.includes('"""(' + portable + ')"""'));
  }
});
