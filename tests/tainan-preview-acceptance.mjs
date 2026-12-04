import {pickupUrl} from "./stop-schedules.js";
const realFetch = window.fetch.bind(window);
const one = selector => document.querySelector(selector);
async function waitFor(test, label) {
  const until = performance.now() + 8000;
  while (!test()) {
    if (performance.now() > until) throw Error(label + " · " + one("[data-preview-live]")?.textContent);
    await new Promise(resolve => setTimeout(resolve, 15));
  }
}
async function audit() {
  await waitFor(() => one("#query") && !one("#query").disabled, "startup");
  const actual = Date, date = "2026-12-04";
  let now = actual.parse(date + "T08:08:10+08:00"), reads = 0;
  window.Date = class extends actual {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "tainan");
  const snapshot = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const stops = snapshot.records.filter(r => r.route_id === area.assigned_trip.route_id).sort((a, b) => a.sequence - b.sequence);
  window.fetch = (url, options) => {
    if (url !== guide.live[area.live_source].url) return realFetch(url, options);
    const row = stops[7 + reads++];
    return Promise.resolve(Response.json({success: true, errorCode: 0, data: [{car: "498-N3", linid: "976473977",
      time: new actual(now).toISOString(), x: row.lon, y: row.lat}]}));
  };
  location.hash = pickupUrl(area.id, stops[9], date, "general");
  await waitFor(() => one(".pickup-map .tracker-vehicle") && one("[data-preview-live]").textContent.includes("498-N3"), "first GPS match");
  if (document.querySelectorAll(".pickup-order li").length !== 10 || one(".city-estimate")) throw Error("First departure scope");
  now = actual.parse(date + "T08:18:00+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => /1 stops? remaining/.test(one("[data-preview-live]")?.textContent), "Dagang sequence progress");
  location.hash = pickupUrl(area.id, stops[10], date, "general");
  await waitFor(() => one('.pickup-order [aria-current="step"]')?.value === 11, "second trip");
  if (one(".pickup-map .tracker-vehicle") || one("[data-preview-live]").textContent.includes("498-N3")) throw Error("Vehicle carried into second trip");
  return {reads};
}
try {
  await realFetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await realFetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
