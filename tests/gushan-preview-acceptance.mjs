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
  let gpsReads = 0, estimateReads = 0, cityRows = [...garbage, ...recycling], fleetPlate = "KEF-5687";
  let streetReport;
  window.fetch = async (url, options) => {
    if (url === guide.live[area.arrivals_source].url) {
      estimateReads++;
      return reply(cityRows);
    }
    if (url === guide.live[area.live_source].url) {
      const r = stops[gpsReads++];
      return reply([{car: fleetPlate, linid: "garbage-unit", x: r.lon, y: r.lat, ...streetReport, time: new clock(now).toISOString()}]);
    }
    return realFetch(url, options);
  };
  location.hash = pickupUrl(area.id, stops[2], date, "general");
  await waitFor(() => one(".city-estimate strong")?.textContent.includes("16:13") && one(".pickup-map .tracker-vehicle"), "paired city window and GPS marker");
  const countdown = kind => one(`[data-relative-window="${kind}"]:not([hidden])`)?.textContent;
  check(countdown("schedule") === "in 5–7 min" && countdown("city") === "in 5–7 min", "Scheduled and city windows need independent countdowns");
  check(one(".city-estimate a")?.href === guide.live[area.arrivals_source].catalog, "Gushan city estimate source missing");
  check(one("[data-preview-live]").textContent.includes("16:08") && !one("[data-preview-live]").textContent.includes("stops remaining"), "An isolated GPS fix confirmed progress");
  now += 115000;
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => /1 stops? remaining/.test(one("[data-preview-live]")?.textContent), "two consecutive matched GPS observations");
  check(one("[data-observed-stop]")?.parentElement.dataset.visitId === stops[1].id &&
    one(".pickup-order [aria-current]")?.dataset.visitId === stops[2].id, "Last observed stop and selected visit must stay distinct");
  check(!one("[data-recent-positions]").hidden && one("[data-recent-positions]").querySelectorAll("li").length === 2, "Matched vehicle positions should retain both device times");
  check(countdown("schedule") === "in 3–5 min" && countdown("city") === "in 3–5 min", "Countdown failed to catch up on resume");
  check(gpsReads === 2 && estimateReads === 1, "Feed cadence or request sharing changed");
  location.hash = pickupUrl(area.id, stops[2], date, "recycling");
  await waitFor(() => one(".city-estimate strong")?.textContent.includes("16:14"), "recycling-specific window");
  check(countdown("city") === "in 4–5 min" && countdown("schedule") === "in 3–5 min", "City forecast replaced the timetable countdown");
  check(one("[data-recent-positions]").hidden && !one("[data-observed-stop]") && !one(".pickup-map .tracker-vehicle") && !one("[data-preview-live]").textContent.includes("KEF-5687"), "Garbage vehicle carried over to recycling");
  location.hash = pickupUrl(area.id, stops[8], date, "recycling");
  await waitFor(() => one(".city-estimate strong")?.textContent.includes("16:32"), "upcoming recycling visit");
  cityRows = garbage;
  fleetPlate = "KEH-6336";
  now = clock.parse(date + "T16:18:06+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => one("[data-preview-live]")?.textContent.includes("no vehicle assignment"), "city dropped the recycling run");
  check(!one(".city-estimate") && !one(".pickup-map .tracker-vehicle") && !one("[data-observed-stop]") &&
    countdown("schedule") === "in 14–17 min", "Withdrawn city assignment kept its estimate or hid the timetable");
  location.hash = pickupUrl(area.id, stops[2], "2026-12-08", "recycling");
  await waitFor(() => one("[data-preview-date]")?.value === "2026-12-08", "future service date");
  check(!countdown("schedule") && !countdown("city") && !one(".city-estimate") && !one(".pickup-map .tracker-vehicle"), "Future service used an undated city response");
  const qianjin = records.find(row => row.district === "前金區" && row.days?.recycling?.includes(5) && Number.isFinite(row.lat));
  check(qianjin, "Missing mapped recycling visit in Qianjin");
  location.hash = pickupUrl(area.id, qianjin, date, "recycling");
  await waitFor(() => one(".pickup-preview h1")?.textContent === qianjin.addr, "Qianjin pickup");
  check(one(".pickup-map .leaflet-marker-pane, .pickup-map .leaflet-overlay-pane") &&
    [...one(".source-line").querySelectorAll("a")].some(a => a.href === "https://data.gov.tw/dataset/107033"),
    "Qianjin map or district source missing");
  check(!one(".city-estimate") && !one(".pickup-map .tracker-vehicle") &&
    one(".pickup-order [aria-current] a")?.hash.includes("stop=" + qianjin.id), "Outside-pilot route/link contaminated");
  const mockedFeeds = window.fetch;
  window.fetch = realFetch;
  location.hash = "trucks?" + new URLSearchParams({area:area.id, date:"2026-12-11", stream:"general", lang:"en"});
  await waitFor(() => one("#district option[value='鼓山區']"), "district selector startup");
  const select = one("#district");
  check(select.value === "" && select.options.length === 39, "All districts must offer 38 Kaohsiung districts");
  for (const [district, count] of Object.entries({"杉林區":79, "桃源區":104, "茂林區":1, "那瑪夏區":6})) {
    const official = guide.calendars[area.id].district.find(entry => entry.name === district).source_url;
    select.value = district;
    check(select.value === district, "Missing district option " + district);
    select.dispatchEvent(new Event("change"));
    await waitFor(() => [...document.querySelectorAll(".pickup-services a")].some(a => a.href === official), district + " official timetable");
    await waitFor(() => area.schedule_districts.includes(district) && Number(one("#stop-count")?.textContent) === count,
      district + " missing locally published pickups");
  }
  const court = records.find(r => r.district === "桃源區" && r.village === "梅山里" && r.addr === "籃球場");
  location.hash = pickupUrl(area.id, court, "2026-12-11", "general");
  await waitFor(() => one(".pickup-preview h1")?.textContent === court.addr, "Taoyuan fixed site");
  check(one(".pickup-time span")?.textContent === "Earliest fixed-stop pickup" &&
    one(".pickup-preview header")?.textContent.includes(court.village) && !one(".pickup-order") && one(".pickup-map").hidden,
    "Taoyuan earliest time, village or map scope");
  const winter = records.find(r => r.id === "khml-winter");
  location.hash = pickupUrl(area.id, winter, "2026-12-11", "general");
  await waitFor(() => one(".pickup-preview h1")?.textContent === winter.addr, "Maolin whole route");
  check(one(".pickup-time span")?.textContent === "Full route, November–March" &&
    one(".pickup-time strong")?.textContent === "15:00–18:00" &&
    !one(".pickup-order,.tracker-vehicle,.city-estimate") && one(".pickup-map").hidden, "Maolin window scope");
  // Replay the observed stop-to-street transition on a separate Friday so the previous
  // visit’s cache cannot supply the assignment or the pin.
  const friday = "2026-12-11";
  window.fetch = mockedFeeds;
  now = clock.parse(friday + "T16:07:00+08:00");
  fleetPlate = "KEF-5687";
  streetReport = {x:120.27913, y:22.65797, location:"光榮里 九如四路1400號前"};
  location.hash = pickupUrl(area.id, stops[8], friday, "general");
  await waitFor(() => one(".pickup-map .tracker-vehicle") && one("[data-preview-live]").textContent.includes("16:07:00"), "first stop GPS observation");
  const firstMarker = one(".tracker-vehicle").style.transform;
  now += 60000;
  streetReport = {x:120.27907, y:22.65845, location:"高雄市鼓山區 九如四路"};
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => one("[data-preview-live]")?.textContent.includes("previously reported this truck near " + stops[0].addr), "fresh city street reading");
  check(one(".tracker-vehicle")?.style.transform !== firstMarker && one(".tracker-vehicle") &&
    one("[data-preview-live]").textContent.includes("16:08:00") && one("[data-recent-positions]").textContent.includes(streetReport.location),
    "Raw street location did not move the pin or preserve the report");
  check(!one("[data-observed-stop],.app-estimate") && !one("[data-preview-live]").textContent.includes("stops remaining"),
    "An intermediate position established a pickup or stop count");
  function deliver(minute, x, y, location) {
    now = clock.parse(friday + "T16:" + minute + ":00+08:00");
    streetReport = {x, y, location};
    document.dispatchEvent(new Event("visibilitychange"));
  }
  deliver("15", 120.28604, 22.66599, "前峰里 翠華路497巷11號前");
  await waitFor(() => one("[data-preview-live]").textContent.includes("16:15:00") && one(".tracker-vehicle"), "named stop 3");
  deliver("16", 120.28613, 22.66526, "高雄市鼓山區 翠華路");
  await waitFor(() => !one(".tracker-vehicle"), "street reading before the next stop was observed");
  check(!one("[data-observed-stop]"), "The turn between two streets established progress prematurely");
  deliver("17", 120.28522, 22.6649, "前峰里 銘傳路24巷口(維多利亞大樓)銘傳路28號");
  await waitFor(() => one("[data-observed-stop]")?.parentElement.dataset.visitId === stops[3].id, "named stop 4 across a corroborated intermediate reading");
  check(one("[data-preview-live]").textContent.includes("5 stops remaining by route order") &&
    one(".pickup-order [aria-current]")?.dataset.visitId === stops[8].id && !one(".app-estimate"),
    "Observed stop, selected stop, remaining count or ETA changed scope");
  return {gpsReads, estimateReads};
}
try {
  await realFetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await realFetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
