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
  const stops = snapshot.records.filter(r => r.route_id === "北區-28").sort((a, b) => a.sequence - b.sequence);
  const rende = snapshot.records.filter(r => r.route_id === "仁德區-461").sort((a, b) => a.sequence - b.sequence);
  let afternoon = false, jialiVisit, xinyingFieldFix;
  window.fetch = (url, options) => {
    if (url !== guide.live[area.live_source].url) return realFetch(url, options);
    if (xinyingFieldFix) {
      reads++;
      return Promise.resolve(Response.json({success: true, errorCode: 0, data: [xinyingFieldFix]}));
    }
    const row = jialiVisit || (afternoon ? rende[reads - 1] : stops[7 + reads]);
    reads++;
    return Promise.resolve(Response.json({success: true, errorCode: 0, data: [{car: jialiVisit ? "089-UT" : afternoon ? "AAQ-008" : "498-N3",
      linid: jialiVisit ? "976586469" : afternoon ? "976594385" : "976473977",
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
  afternoon = true;
  now = actual.parse(date + "T14:30:30+08:00");
  location.hash = pickupUrl(area.id, rende[4], date, "general");
  await waitFor(() => one("[data-preview-live]")?.textContent.includes("AAQ-008"), "Rende assigned vehicle");
  if (one(".pickup-time strong").textContent !== "14:48–14:50" || document.querySelectorAll(".pickup-order li").length !== 22)
    throw Error("Rende published window or reviewed stop list missing");
  const sources = [...document.querySelectorAll(".source-line a")].map(a => a.href);
  const assigned = area.assigned_trips.find(t => t.route_id === "仁德區-461");
  if (![assigned.source_url, ...assigned.sources].every(link => sources.includes(link))) throw Error("Rende sources missing");
  now = actual.parse(date + "T14:35:40+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => /2 stops? remaining/.test(one("[data-preview-live]")?.textContent), "Rende stop progress");
  if (one(".city-estimate,.app-estimate")) throw Error("Unexpected Rende ETA");
  jialiVisit = snapshot.records.find(r => r.id === "佳里區-153-4");
  now = actual.parse(date + "T14:41:00+08:00");
  location.hash = pickupUrl(area.id, jialiVisit, date, "general");
  await waitFor(() => one("[data-preview-live]")?.textContent.includes("089-UT"), "Jiali regular vehicle");
  if (one(".pickup-time strong").textContent !== "14:38–14:43" || document.querySelectorAll(".pickup-order li").length !== 22)
    throw Error("Jiali departure windows or reviewed visit count changed");
  if (one("[data-preview-live]").textContent.includes("AAQ-008")) throw Error("Rende vehicle shown in Jiali");
  // The city device reported at 20:14:56. Its position was first read at
  // 20:16:11 and the same device time was still present at 20:20:09.
  xinyingFieldFix = {car: "495-N3", linid: "976597450", time: "2026-12-04 20:14:56", x: 120.304512, y: 23.302222};
  now = actual.parse(date + "T20:16:11+08:00");
  const xinyingStop = snapshot.records.find(row => row.id === "新營區-273-39");
  location.hash = pickupUrl(area.id, xinyingStop, date, "general");
  await waitFor(() => one(".pickup-map .tracker-vehicle") && one("[data-preview-live]")?.textContent.includes("495-N3"), "Xinying city field position");
  if (one(".pickup-time strong").textContent !== "20:15–20:16" || document.querySelectorAll(".pickup-order li").length !== 26 ||
      ![...document.querySelectorAll("a")].some(a => a.href.startsWith("https://clean.tnepb.gov.tw/index.aspx?seq=9778")) ||
      /stops? remaining/i.test(one("[data-preview-live]").textContent)) throw Error("Xinying time, operator link or single-fix scope");
  now = actual.parse(date + "T20:20:09+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => !one(".pickup-map .tracker-vehicle") && !one("[data-preview-live]")?.textContent.includes("495-N3"), "Xinying expired position");
  xinyingFieldFix = {car: "KER-3720", linid: "840797984", time: "2026-12-04 20:29:40", x: 120.294653, y: 23.300478};
  now = actual.parse(date + "T20:31:11+08:00");
  const route8Stop = snapshot.records.find(row => row.id === "新營區-280-52");
  location.hash = pickupUrl(area.id, route8Stop, date, "general");
  await waitFor(() => one(".pickup-map .tracker-vehicle") && one("[data-preview-live]")?.textContent.includes("KER-3720"), "Xinying route 8 field position");
  if (one(".pickup-time strong").textContent !== "20:37–20:43" ||
      !one("[data-tainan-stop-status] a").href.includes("seq=12656") || one("[data-preview-live]").textContent.includes("495-N3"))
    throw Error("Xinying route 8 window, vehicle or city link");
  return {reads};
}
try {
  await realFetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await realFetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
