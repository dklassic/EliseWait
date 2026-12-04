// Replay the city's retained 16:03:04 release at its real receipt time.
import {pickupUrl} from "./stop-schedules.js";
const realFetch = window.fetch.bind(window);
const one = selector => document.querySelector(selector);
const check = (value, label) => { if (!value) throw Error(label); };
async function until(test, label) {
  const end = performance.now() + 8000;
  while (!test()) {
    if (performance.now() >= end) throw Error(label + " · " + one("[data-preview-live]")?.textContent);
    await new Promise(done => setTimeout(done, 20));
  }
}
async function audit() {
  await until(() => one("#query") && !one("#query").disabled, "guide startup");
  const date = "2026-12-04", NativeDate = Date;
  const received = NativeDate.parse(date + "T16:03:04.124+08:00");
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [received])); }
    static now() { return received; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "kaohsiung");
  const {records} = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const stop = records.find(r => r.id === "gushan-966f48dd8f61ff627e23");
  const gps = guide.live[area.live_source], city = guide.live[area.arrivals_source];
  let estimateReads = 0, gpsReads = 0;
  window.fetch = (url, options) => {
    if (url === gps.url) { gpsReads++; throw Error("unexpected vehicle feed for a city-estimate-only visit"); }
    if (url === city.url) {
      estimateReads++;
      return Promise.resolve(Response.json({success:true, errorCode:0, data:[
        {area:"鼓山區", village:"龍水里", car_licence:"KEH-6238", trips_name:"1", area_name:"一",
         caption:"青海路、美術南二路口(青海路291號)", today_s:"16:04", today_e:"16:06", estime_s:"16:01", estime_e:"16:03", task:"垃圾"},
      ]}));
    }
    return realFetch(url, options);
  };
  location.hash = pickupUrl(area.id,stop,date,"general");
  await until(() => one(".city-estimate strong")?.textContent === "16:01–16:03", "exact city estimate");
  check(one(".city-estimate a")?.href === city.catalog &&
    one(".pickup-preview .source-line")?.textContent.includes("Verified service days"), "city/weekday sources");
  check(!one(".tracker-vehicle, .app-estimate, [data-observed-stop]") && !one("[data-preview-live]").textContent.includes("stops remaining"),
    "estimate-only visit acquired progress or an app ETA");
  location.hash = pickupUrl(area.id,stop,date,"food");
  await until(() => !one(".city-estimate") && location.hash.includes("stream=food"), "material switch");
  location.hash = pickupUrl(area.id,stop,"2026-12-05","general");
  await until(() => one(".pickup-preview") && !one(".city-estimate") && location.hash.includes("2026-12-05"), "other service date");
  return {estimateReads,gpsReads};
}
try { await realFetch("/__result", {method:"POST", body:JSON.stringify(await audit())}); }
catch (error) { await realFetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack || String(error)})}); }
