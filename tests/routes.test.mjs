import assert from "node:assert/strict";
import test from "node:test";
import { readRoute } from "../crates/trash-web/static/common.js";

test("shared routes preserve literal question marks and take precedence over page parameters", () => {
  const page = new URL("https://example.test/guide/?area=taipei#guide?query=bottle?&lang=en");
  const {path, params} = readRoute(page);
  assert.equal(path, "guide");
  assert.deepEqual(Object.fromEntries(params), {query: "bottle?", lang: "en"});
  page.hash = "#home";
  assert.equal(readRoute(page).params.size, 0);
  page.hash = "";
  assert.equal(readRoute(page).params.get("area"), "taipei");
});
