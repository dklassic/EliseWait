// Replay the city's 13:54:37 Fengyuan observation against the full published timetable.
import {pickupUrl} from "./stop-schedules.js";
const realFetch = window.fetch.bind(window);
const one = selector => document.querySelector(selector);
async function until(test, label) {
  const end = performance.now() + 10000;
  while (!test()) {
    if (performance.now() >= end) throw Error(label + " · " + one("[data-preview-live]")?.textContent);
    await new Promise(done => setTimeout(done, 20));
  }
}
const check = (value, label) => { if (!value) throw Error(label); };
async function audit() {
  await until(() => one("#query") && !one("#query").disabled, "app startup");
  const date = "2026-12-04", clock = Date;
  let now = clock.parse(date + "T14:00:00+08:00"), reads = 0;
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "taichung");
  const {records} = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const selected = records.find(r => r.id === "taichung-c09ba17da90a3c587598-1356-1359");
  const gps = guide.live[area.live_source];
  window.fetch = async (url, options) => {
    if (url !== gps.url) return realFetch(url, options);
    reads++;
    return Response.json([{lineid: "29085", car: "KED-9067", time: "20261204T135437",
      location: "臺中市豐原區 鎌村里", X: "120.730358", Y: "24.230197"}]);
  };
  location.hash = pickupUrl(area.id, selected, date, "general");
  await until(() => one(".pickup-map .tracker-vehicle") && one("[data-preview-live]")?.textContent.includes("70 m"), "address sighting and truck marker");
  check(one("[data-preview-live]").textContent.includes("13:54:37") && !one(".pickup-order, .app-estimate, .city-estimate"),
    "Unverified progress, arrival or observation time");
  check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === selected.point_source_url) &&
    one("[data-preview-live] a").href === gps.catalog, "Municipal sources missing");
  now += 65000;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => !one(".pickup-map .tracker-vehicle") && !one("[data-preview-live]").textContent.includes("KED-9067"), "expired observation");
  location.hash = pickupUrl(area.id, selected, date, "recycling");
  await until(() => one(".pickup-materials [aria-current]")?.href.includes("stream=recycling") ||
    location.hash.includes("stream=recycling") && one(".pickup-time small"), "recycling preview");
  check(!one(".tracker-vehicle") && reads === 1, "Garbage observation reused or request sent outside service");
  return {reads, id: selected.id};
}
try { await realFetch("/__result", {method: "POST", body: JSON.stringify(await audit())}); }
catch (error) { await realFetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})}); }
