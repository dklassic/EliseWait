// The 14:38:51 official fleet download contained this 14:34:41 observation.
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
  let now = clock.parse(date + "T14:38:51+08:00");
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const guide = await (await realFetch("./data/guide.json")).json();
  const area = guide.areas.find(a => a.id === "chiayi-city");
  const {records} = await (await realFetch("./data/snapshots/" + area.schedule_source + ".json")).json();
  const row = records.find(r => r.id === "moenv-II20027-1-b78f44597f76");
  let reads = 0;
  window.fetch = async (url, options) => {
    if (url !== "/api/trucks/chiayi-city") return realFetch(url, options);
    reads++;
    return Response.json({source:area.live_source, vehicles:[{id:"KEH-0912", route:"16",
      address:"嘉義市西區 光路里", when:clock.parse(date + "T14:34:41+08:00"), lat:23.459903, lon:120.442647}]});
  };
  location.hash = pickupUrl(area.id, row, date, "general");
  await until(() => one(".pickup-map .tracker-vehicle") && one("[data-preview-live]")?.textContent.includes("last reported near"), "verified vehicle on the lane");
  const info = one("[data-preview-live]").textContent;
  check(info.includes("14:34:41") && info.includes("KEH-0912") && info.includes(row.addr), "Missing observation");
  check(!one(".pickup-map .leaflet-overlay-pane path, .pickup-map .leaflet-overlay-pane canvas, .app-estimate, .city-estimate, [data-observed-stop]") &&
    !info.includes("stops remaining"), "Unverified stop pin, route or progress");
  check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === area.chiayi_trip.stops[0].source_url),
    "City house-number source missing");
  Object.defineProperty(navigator, "onLine", {configurable:true, get:() => false});
  window.dispatchEvent(new Event("offline"));
  await until(() => one(".pickup-map")?.hidden && !one(".tracker-vehicle"), "offline hides truck");
  Object.defineProperty(navigator, "onLine", {configurable:true, get:() => true});
  window.dispatchEvent(new Event("online"));
  await until(() => one(".pickup-map .tracker-vehicle"), "online restores fresh report");
  now = clock.parse(date + "T14:43:00+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => one(".pickup-map").hidden && !one(".tracker-vehicle"), "expired vehicle-only map");
  const next = records.find(r => r.route_id === row.route_id && r.sequence === 2);
  location.hash = pickupUrl(area.id, next, date, "general");
  await until(() => one(".pickup-preview h1")?.textContent === next.addr, "onward timetable");
  check(!one(".tracker-vehicle") && one(".pickup-map").hidden && reads === 1, "Sighting attached to another stop");
  const house = records.find(r => r.addr === "北社尾路570號（週一、五）" && r.point_basis === "house_number");
  check(house?.district === "西區" && house.village === "北湖里", "Missing West District house-number match");
  location.hash = pickupUrl(area.id, house, date, "general");
  await until(() => one(".pickup-preview h1")?.textContent === house.addr &&
    one(".pickup-map .leaflet-overlay-pane canvas"), "House-number reference map");
  check(!one(".pickup-map").hidden && one(".pickup-map + .meta").textContent.includes("approximate house-number"),
    "Missing house-number qualifier");
  check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === house.point_source_url) &&
    house.point_source_url === "https://data.gov.tw/dataset/179401", "Missing municipal coordinate source");
  check(!one(".tracker-vehicle, .city-estimate, .app-estimate") && reads === 1, "Static pin acquired vehicle information");
  for (const [address, note] of [["健康十三路102號斜對面", "diagonally across the street"], ["健康三路65號對面(羽球館)", "across the street"]]) {
    const visit = records.find(r => r.addr === address);
    location.hash = pickupUrl(area.id, visit, date, "general");
    await until(() => one(".pickup-preview h1")?.textContent === address, "Huzinei side-qualified stop");
    const walking = one('.pickup-preview a[href*="maps/dir"]');
    check(!one(".pickup-map").hidden && one(".pickup-map + .meta").textContent.includes(note), "Pickup side missing from map");
    check(new URL(walking.href).searchParams.get("destination") === "嘉義市西區" + address, "Directions lost printed pickup side or landmark");
    check(!one(".tracker-vehicle, .city-estimate, .app-estimate") && reads === 1, "Offset stop started live tracking");
  }
  location.hash = "trucks?" + new URLSearchParams({area:area.id, district:"西區", date, stream:"general", lang:"en"});
  await until(() => one("#place-query") && one("#district")?.value === "西區", "West District pickup search");
  const search = one("#place-query");
  search.value = "羽球館"; search.dispatchEvent(new Event("input"));
  await until(() => one("#listing .place-row strong")?.textContent === "健康三路65號對面(羽球館)", "Search by printed landmark");
  check(one("#listing .place-row").textContent.includes("across the street") &&
    one("#stop-key-label").textContent.includes("reference houses"), "Search or truck-map legend lost reference side");
  const directions = one('#listing .place-row a[href*="maps/dir"]');
  check(new URL(directions.href).searchParams.get("destination") === "嘉義市西區健康三路65號對面(羽球館)", "Search walks to the house pin");
  return {reads, id:row.id};
}
try { await realFetch("/__result", {method:"POST", body:JSON.stringify(await audit())}); }
catch (error) { await realFetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack || String(error)})}); }
