import {pickupUrl} from "/stop-schedules.js";
import {pickupServices} from "/pickup-services.js";
import {state} from "/common.js";

const guide = await (await fetch("/data/guide.json")).json();
const check = (condition, message) => { if (!condition) throw Error(message); };
const cleanbusWeb = {
  changhua: ["彰化市", "二水鄉", "田中鎮", "伸港鄉", "秀水鄉", "芬園鄉", "溪州鄉"],
  nantou: ["草屯鎮", "集集鎮"], taitung: ["臺東市"], penghu: ["馬公市"],
};
function checkCleanbus(template, area, district) {
  const web = template.querySelector("[data-cleanbus-map]");
  const mobile = template.querySelector("[data-cleanbus-app]");
  const expectedWeb = cleanbusWeb[area.id]?.includes(district) || false;
  const expectedApp = area.id === "keelung" || (area.id === "nantou" && district === "仁愛鄉");
  check(!!web === expectedWeb && !!mobile === expectedApp, "Wrong 清運e點通 service for " + area.id + district);
  if (web) check(web.textContent.includes(area.name_zh + district) && web.querySelector("a").href === guide.cleanbus.map_url,
    "Missing browser region or link for " + district);
  if (mobile) {
    const links = [...mobile.querySelectorAll("a")].map(a => a.href);
    check(links.includes(guide.cleanbus.android_url) && links.includes(guide.cleanbus.ios_url) === (district === "仁愛鄉"),
      "Wrong 清運e點通 mobile platform for " + area.id + district);
  }
}
async function openVisit(area, row, date) {
  location.hash = pickupUrl(area.id, row, date);
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    const panel = document.querySelector(".pickup-preview");
    if (panel?.querySelector("h1")?.textContent === row.addr &&
        panel.querySelector("[data-preview-date]")?.value === date &&
        panel.querySelector("header")?.textContent.includes(row.route)) return panel;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw Error("Could not open " + area.id + " visit " + row.id);
}
async function audit() {
  // Deep links inherit the active language. Wait for the app to apply the
  // incoming English route before constructing the first resident link.
  const startup = performance.now() + 5000;
  while (!document.querySelector("#place-panel") || document.documentElement.lang !== "en") {
    if (performance.now() > startup) throw Error("English app did not finish initialization");
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  const clock = Date, now = clock.parse("2026-12-04T15:30:00+08:00");
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  let visited = 0, scoped = 0, operators = 0, providerTowns = 0, cleanbusTowns = 0;
  for (const area of guide.areas) {
    check(area.schedule && area.schedule_source, "Missing timetable for " + area.id);
    const snapshot = await (await fetch("/data/snapshots/" + area.schedule_source + ".json")).json();
    const row = snapshot.records.find(r => r.days?.garbage?.length) || snapshot.records[0];
    const day = row.days?.garbage?.[0] ?? 1;
    const date = "2026-12-" + String(6 + day).padStart(2, "0");
    const panel = await openVisit(area, row, date);
    check(panel.querySelector(".pickup-time strong")?.textContent.includes(row.time), area.id + " published time missing");
    check(!panel.querySelector(".city-estimate, .app-estimate"), area.id + " unverified future estimate");
    const sourceLinks = [...panel.querySelectorAll(".source-line a")].map(a => a.href);
    check(sourceLinks.includes(row.source_url || snapshot.catalog), area.id + " timetable citation missing");
    const template = document.createElement("div");
    template.innerHTML = pickupServices(guide, area);
    checkCleanbus(template, area, "");
    check(template.querySelector(".pickup-services a.button").href === area.tracker_url, area.id + " wrong official lookup");
    if (area.id === "chiayi-city") {
      for (const district of ["", "東區", "西區"]) {
        template.innerHTML = pickupServices(guide, area, district);
        const links = [...template.querySelectorAll("a")];
        check(links.some(a => a.href === "https://icmp-ws.chiayi.gov.tw/001/Upload/399/relpic/9150/954686/ed452588-2076-48df-af8d-3608c97d9b1b.png" &&
          a.textContent.includes("fixed-stop timetable (23 sites citywide)")), "Missing official fixed-stop sheet in " + district);
        check(links.some(a => a.href === "https://epb.chiayi.gov.tw/News_Content.aspx?n=4116&s=954686" &&
          a.textContent.includes("October 15")), "Missing fixed-stop source notice in " + district);
      }
      template.innerHTML = pickupServices(guide, area);
    }
    if (area.schedule_partial) {
      check(!guide.daily_routes[area.id] && template.querySelector(".pickup-services p"), area.id + " scope ambiguous");
      scoped++;
    }
    for (const operator of area.operator_services || []) {
      for (const town of operator.districts) {
        template.innerHTML = pickupServices(guide, area, town);
        check(template.querySelector("a.button").href === operator.url, area.id + " wrong township lookup " + town);
        operators++;
      }
    }
    const map = guide.resident_vehicle_map;
    const supported = map.districts[area.id] || [];
    for (const town of guide.calendars[area.id]?.district || []) {
      template.innerHTML = pickupServices(guide, area, town.name);
      checkCleanbus(template, area, town.name);
      if (template.querySelector("[data-cleanbus-map]")) cleanbusTowns++;
      const handoff = template.querySelector("[data-resident-vehicle-map]");
      check(!!handoff === supported.includes(town.name), area.id + " wrong external coverage for " + town.name);
      if (!handoff) continue;
      const name = map.menu_names[town.name] || town.name;
      check(handoff.textContent.includes(name) && handoff.textContent.includes("search icon"),
        "Missing provider picker instructions for " + name + ": " + handoff.textContent);
      check([...template.querySelectorAll("a")].filter(a => a.href === map.url).length === 1,
        "Expected a single provider link for " + name);
      providerTowns++;
    }
    if (area.id === "penghu") {
      const provider = area.cleanbus_routes.find(r => r.route === "X88020001");
      const stop = snapshot.records.find(r => r.id === provider.visits[0]);
      const selected = await openVisit(area, stop, "2026-12-04");
      const external = selected.querySelector("[data-cleanbus-route]");
      check(external?.querySelector("a").href === provider.url && external.textContent.includes(stop.addr) &&
        external.textContent.includes("stop 1"), "Magong route and numbered pickup link");
      check(!selected.querySelector("[data-cleanbus-map]"), "Repeated generic picker");
      const other = snapshot.records.find(r => r.route_id === provider.route && !provider.visits.includes(r.id));
      checkCleanbus(await openVisit(area,other,"2026-12-04"), area, other.district);
      check(!selected.querySelector(".app-estimate, .city-estimate"), "Magong tracker created a local estimate");
      check([...selected.querySelectorAll(".source-line a")].some(a => a.href === area.operator_services[0].url),
        "Magong municipal lookup missing from selected stop");
      const future = await openVisit(area, stop, "2026-12-11");
      check(!future.querySelector("[data-cleanbus-map], [data-cleanbus-route]"), "Live map offered for a future visit");
      state.lang = "zh-Hant-TW";
      template.innerHTML = pickupServices(guide, area, stop.district);
      check(template.querySelector("[data-cleanbus-map]")?.textContent.includes("輸入附近路名後查詢"), "Chinese tracker instructions");
      state.lang = "en";
    }
    visited++;
  }
  return {visited, scoped, operators, providerTowns, cleanbusTowns};
}
try { await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())}); }
catch (error) { await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error)})}); }
