// Foreground replay on a built app. Only the city's two responses and clock are simulated.
import {pickupUrl} from "./stop-schedules.js";
const realFetch = window.fetch.bind(window);
const one = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function waitFor(test, label) {
  const end = performance.now() + 8000;
  while (!test()) {
    if (performance.now() >= end) throw Error(label + " · " + one("[data-preview-live]")?.textContent);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function audit() {
  await waitFor(() => one("#query") && !one("#query").disabled, "app startup");
  const clock = Date, date = "2026-12-04";
  let now = clock.parse(date + "T16:08:05+08:00");
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "kaohsiung");
  const {records} = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const stops = records.filter(r => r.route_id === "鼓山區-三-1").sort((a, b) => a.sequence - b.sequence);
  const garbage = stops.map(r => ({area: r.district, village: r.village, area_name: r.responsibility, trips_name: r.run,
    caption: r.addr, task: "垃圾", car_licence: "KEF-5687", today_s: r.time, today_e: r.end_time, estime_s: r.time, estime_e: r.end_time}));
  const recycling = garbage.map(r => ({...r, task: "資收", car_licence: "KEH-6336", estime_s: r.caption === stops[2].addr ? "16:14" : r.estime_s}));
  const reply = data => Response.json({success: true, errorCode: 0, data});
  let gpsReads = 0, estimateReads = 0;
  window.fetch = async (url, options) => {
    if (url === guide.live[area.arrivals_source].url) {
      estimateReads++;
      return reply([...garbage, ...recycling]);
    }
    if (url === guide.live[area.live_source].url) {
      const r = stops[gpsReads++];
      return reply([{car: "KEF-5687", linid: "garbage-unit", x: r.lon, y: r.lat, time: new clock(now).toISOString()}]);
    }
    return realFetch(url, options);
  };
  location.hash = pickupUrl(area.id, stops[2], date, "general");
  await waitFor(() => one(".city-estimate strong")?.textContent.includes("16:13") && one(".pickup-map .tracker-vehicle"), "paired city window and GPS marker");
  check(one("[data-preview-live]").textContent.includes("16:08") && !one("[data-preview-live]").textContent.includes("stops remaining"), "An isolated GPS fix confirmed progress");
  now += 115000;
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => /1 stops? remaining/.test(one("[data-preview-live]")?.textContent), "two consecutive matched GPS observations");
  check(gpsReads === 2 && estimateReads === 1, "Feed cadence or request sharing changed");
  location.hash = pickupUrl(area.id, stops[2], date, "recycling");
  await waitFor(() => one(".city-estimate strong")?.textContent.includes("16:14"), "recycling-specific window");
  check(!one(".pickup-map .tracker-vehicle") && !one("[data-preview-live]").textContent.includes("KEF-5687"), "Garbage vehicle carried over to recycling");
  location.hash = pickupUrl(area.id, stops[2], "2026-12-08", "recycling");
  await waitFor(() => one("[data-preview-date]")?.value === "2026-12-08", "future service date");
  check(!one(".city-estimate") && !one(".pickup-map .tracker-vehicle"), "Future service used an undated city response");
  return {gpsReads, estimateReads};
}
try {
  await realFetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await realFetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
