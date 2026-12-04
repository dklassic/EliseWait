// Exact city and truck observations from the 4 December 2026 field check in Xiaogang.
import {pickupUrl} from "./stop-schedules.js";
const realFetch = window.fetch.bind(window);
const one = selector => document.querySelector(selector);
async function until(test, label) {
  const end = performance.now() + 8000;
  while (!test()) {
    if (performance.now() >= end) throw Error(label + " · " + one("[data-preview-live]")?.textContent);
    await new Promise(done => setTimeout(done, 20));
  }
}
const check = (value, label) => { if (!value) throw Error(label); };
async function audit() {
  await until(() => one("#query") && !one("#query").disabled, "app startup");
  const date = "2026-12-04", clock = Date;
  const now = clock.parse(date + "T14:23:13+08:00");
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "kaohsiung");
  const {records} = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const stop = records.find(r => r.id === "kaohsiung-64656a1ca102b5f69542");
  const gps = guide.live[area.live_source], estimates = guide.live[area.arrivals_source];
  const city = data => Response.json({success:true, errorCode:0, data});
  let reads = 0;
  window.fetch = async (url, options) => {
    if (url === estimates.url) {
      reads++;
      return city([{area:"小港區", village:"正苓里", car_licence:"KEP-5815", trips_name:"1", area_name:"配套一",
        caption:"康莊路崇文路口", today_s:"14:20", today_e:"14:40", estime_s:"14:20", estime_e:"14:40", task:"垃圾"}]);
    }
    if (url === gps.url) {
      reads++;
      return city([{linid:"1070200420", car:"KEP-5815", time:"2026-12-04T14:22:48",
        location:"正苓里 康莊路崇文路口", x:"120.35222", y:"22.56828"}]);
    }
    return realFetch(url, options);
  };
  location.hash = "trucks?area=kaohsiung&district=" + encodeURIComponent(stop.district) + "&date=" + date + "&lang=en&stream=general";
  await until(() => one("#pilot-routes a")?.href.includes(stop.id), "District shortcut selects the currently open window");
  check(one("#pilot-routes a").textContent.includes("14:20"), "Shortcut omits its scheduled time");
  one('#stream input[value="food"]').click();
  check(!one("#pilot-routes a"), "A garbage-only pilot appeared for food");
  one('#stream input[value="general"]').click();
  one("#pilot-routes a").click();
  await until(() => one(".city-estimate strong")?.textContent === "14:20–14:40" &&
    one(".pickup-map .tracker-vehicle"), "City window and fixed-stop observation");
  const report = one("[data-preview-live]").textContent;
  check(report.includes("14:22:48") && report.includes("KEP-5815") && !report.includes("stops remaining") &&
    !one(".app-estimate, .pickup-order"), "Unverified route progress or observation");
  check(one(".city-estimate a")?.href === estimates.catalog &&
    [...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === stop.days_correction.garbage.source_url),
    "Missing estimate or weekday source");
  location.hash = pickupUrl(area.id, stop, date, "food");
  await until(() => one(".pickup-materials [aria-current]")?.href.includes("stream=food"), "food schedule");
  check(!one(".city-estimate, .tracker-vehicle") && reads === 2, "Garbage vehicle carried over to food");
  return {reads, stop: stop.id};
}
try { await realFetch("/__result", {method:"POST", body:JSON.stringify(await audit())}); }
catch (error) { await realFetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack || String(error)})}); }
