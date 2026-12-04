import {pickupUrl} from "./stop-schedules.js";

const realFetch = window.fetch.bind(window);
const one = selector => document.querySelector(selector);
const check = (value, message) => { if (!value) throw Error(message); };
async function until(test, message) {
  const end = performance.now() + 6000;
  while (!test()) {
    if (performance.now() >= end) throw Error(message + " · " + one("[data-preview-live]")?.textContent);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
async function replay() {
  await until(()=>one("#query") && !one("#query").disabled, "app startup");
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a=>a.id === "chiayi-city"), trip = area.chiayi_street_trip;
  const snapshot = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const coverage = await (await realFetch("./data/truck-coverage.json")).json();
  const field = coverage.areas.find(a=>a.id === area.id).field_evidence.find(e=>e.kind === "field_street_motion");
  const row = snapshot.records.find(r=>r.id === field.visits[1]);
  const clock = Date;
  let index = 0, now = clock.parse(field.samples[index].received), reads = 0;
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  window.fetch = async (url, options) => {
    if (url !== "/api/trucks/chiayi-city") return realFetch(url, options);
    reads++;
    const sample = field.samples[index];
    return Response.json({source:area.live_source,vehicles:[{id:field.plate,route:field.service,address:sample.caption,
      lat:sample.lat,lon:sample.lon,when:clock.parse(field.date + "T" + sample.when + "+08:00")}]});
  };
  location.hash = pickupUrl(area.id,row,field.date,"general");
  await until(()=>one(".pickup-map .tracker-vehicle") && one("[data-preview-live]")?.textContent.includes(field.samples[0].when), "first field fix");
  check(one(".pickup-map + .meta").textContent.includes("published intersection"), "missing intersection qualifier");
  check(trip.sources.every(src=>[...one(".source-line").querySelectorAll("a")].some(a=>a.href === src)), "missing geographic sources");
  check(one("[data-preview-live]").textContent.includes("north") && !one("[data-preview-live]").textContent.includes("moving south"), "movement before second device fix");
  for (index=1; index<field.samples.length; index++) {
    now = clock.parse(field.samples[index].received);
    document.dispatchEvent(new Event("visibilitychange"));
    await until(()=>reads === index+1 && (index<3 ? one("[data-preview-live]")?.textContent.includes(field.samples[index].when) :
      !one(".tracker-vehicle") && !one("[data-preview-live]").textContent.includes("Checking")), "field response " + index);
    const text = one("[data-preview-live]").textContent;
    if (index<3) {
      check(text.includes("north") && text.includes("moving south"), "two qualified locations did not show southbound motion");
      check(!one("[data-recent-positions]").hidden, "recorded GPS history missing");
    } else {
      check(!text.includes("moving south") && one("[data-recent-positions]").hidden, "out-of-scope report retained live movement");
    }
    check(!one(".city-estimate,.app-estimate,[data-observed-stop]") && !text.includes("stops remaining"), "street sighting claimed arrival or count");
  }
  return {reads,stop:row.id};
}
try { await realFetch("/__result",{method:"POST",body:JSON.stringify(await replay())}); }
catch (error) { await realFetch("/__result",{method:"POST",body:JSON.stringify({error:String(error.stack || error)})}); }
