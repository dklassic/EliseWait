// The loopback harness supplies a single stop row reconstructed from the dated archived evidence.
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
async function audit() {
  await until(() => one("#query") && !one("#query").disabled, "startup");
  const {stop,scope,received,date,cityWindow} = await (await realFetch("/__review-preview")).json();
  const NativeDate = Date;
  const now = NativeDate.parse(received);
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "kaohsiung");
  let estimateReads = 0, gpsReads = 0;
  window.fetch = (url, options) => {
    if (url === guide.live[area.live_source].url) { gpsReads++; throw Error("unexpected GPS subscription"); }
    if (url === guide.live[area.arrivals_source].url) {
      estimateReads++;
      return Promise.resolve(Response.json({success:true,errorCode:0,data:[
        {area:stop.district,village:stop.village,car_licence:scope.plate,trips_name:stop.run,area_name:stop.responsibility,
          caption:stop.addr,today_s:stop.time,today_e:stop.end_time,estime_s:cityWindow[0],estime_e:cityWindow[1],
          task:scope.stream === "recycling" ? "資收" : "垃圾"},
      ]}));
    }
    return realFetch(url, options);
  };
  location.hash = pickupUrl(area.id,stop,date,scope.stream === "garbage" ? "general" : "recycling");
  const expected = cityWindow[0] === cityWindow[1] ? cityWindow[0] : cityWindow.join("–");
  await until(() => one(".city-estimate strong")?.textContent === expected, "district city forecast");
  if (one(".tracker-vehicle, .app-estimate, [data-observed-stop]")) throw Error("unexpected vehicle, progress or app ETA");
  return {estimateReads,gpsReads,stop:stop.id};
}
try { await realFetch("/__result", {method:"POST", body:JSON.stringify(await audit())}); }
catch (error) { await realFetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack || String(error)})}); }
