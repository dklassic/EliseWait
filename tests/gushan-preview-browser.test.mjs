import assert from "node:assert/strict";
import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("the selected Gushan pickup follows a service-specific vehicle and city window at separate feed cadences", async () => {
  const result = await runBrowserAudit("gushan-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {gpsReads: 8, estimateReads: 4});
});

test("a Xiaogang resident can open the field-verified city estimate and truck at their selected fixed stop", async () => {
  const result = await runBrowserAudit("xiaogang-preview-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {reads: 2, stop: "kaohsiung-64656a1ca102b5f69542"});
});

test("a field-reviewed Friday Gushan stop reads its city estimate without subscribing to GPS", async () => {
  const result = await runBrowserAudit("kaohsiung-estimate-only-acceptance.mjs", "#guide?area=taipei&lang=en");
  assert.deepEqual(result, {estimateReads:1, gpsReads:0});
});

test("each additional district resolves the city's native route, exact pickup, material and forecast", async () => {
  const {readFile} = await import("node:fs/promises");
  const review = JSON.parse(await readFile("data/stop-estimate-reviews/kaohsiung.json"));
  const {records} = JSON.parse(await readFile("data/snapshots/kaohsiung-gushan-stop-schedule.json"));
  for (const scope of review.scopes.filter(s => !s.route.startsWith("鼓山區-"))) {
    const capture = scope.capture || review;
    const localTime = h => Date.parse(capture.date + "T" + h + ":00+08:00");
    let example;
    for (const [id, windows] of Object.entries(scope.city_windows)) {
      const stop = records.find(r => r.id === id);
      const i = capture.city_files.findIndex((c,i) => {
        const time = Date.parse(c.received);
        return time >= localTime(stop.time) - 3600000 && time <= localTime(stop.end_time) + 1800000 &&
          time < localTime(windows[i][1]) + 60000;
      });
      if (i >= 0) {
        example = {stop,scope,received:capture.city_files[i].received,date:capture.date,cityWindow:windows[i]};
        break;
      }
    }
    assert.ok(example, scope.route + " has an archived preview time");
    const result = await runBrowserAudit("kaohsiung-district-estimate-acceptance.mjs", "#guide?area=taipei&lang=en",
      (_request, response, path) => {
        if (path !== "/__review-preview") return false;
        response.setHeader("Content-Type","application/json");
        response.end(JSON.stringify(example));
        return true;
      });
    assert.deepEqual(result,{estimateReads:1,gpsReads:0,stop:example.stop.id});
  }
});
