import {pickupUrl} from "./stop-schedules.js";
const q = s => document.querySelector(s);
const check = (v, reason) => { if (!v) throw Error(reason); };
async function until(test, reason) {
  const end = performance.now() + 20000;
  while (!await test()) {
    if (performance.now() > end) throw Error(reason);
    await new Promise(next => setTimeout(next, 20));
  }
}
async function audit() {
  await until(() => q("#query") && !q("#query").disabled && navigator.serviceWorker.controller, "controlled app");
  const source = "new-taipei-stop-schedule", date = "2026-12-11";
  const snap = await (await fetch("./data/snapshots/" + source + ".json")).json();
  const stop = snap.records[0], path = "./data/snapshots/" + snap.street_shapes[0].asset + ".json";
  let parts;
  const original = L.geoJSON;
  L.geoJSON = (...args) => {
    const group = original(...args);
    parts = group.getLayers()[0].getLatLngs().map(line => line.length);
    return group;
  };
  location.hash = pickupUrl("new-taipei",stop,"2026-12-10","general");
  await until(() => q(".pickup-preview h1")?.textContent === stop.addr, "unmatched weekday");
  check(!parts && !(await caches.match(path)), "ineligible shape fetched or drawn");
  location.hash = pickupUrl("new-taipei",stop,date,"general");
  await until(async () => (await fetch("/__shape-pending")).json(), "pending shape request");
  location.hash = pickupUrl("new-taipei",stop,"2026-12-10","general");
  await until(() => q("[data-preview-date]")?.value === "2026-12-10", "leave the matched visit during transfer");
  await fetch("/__shape-release", {method:"POST"});
  await until(() => caches.match(path), "cached original shape");
  check(!parts && !q("[data-map-legend]")?.textContent.includes("published street route"), "late geometry reached wrong date");
  location.hash = pickupUrl("new-taipei",stop,date,"general");
  await until(() => q("[data-map-legend]")?.textContent.includes("published street route"), "attributed shape");
  const links = [...q("[data-map-legend]").querySelectorAll("a")].map(a => a.href);
  check(links.includes("https://municipal.example.invalid/route") && links.includes("https://municipal.example.invalid/terms"),
    "publication and reuse links");
  check(!q("[data-map-legend]").textContent.includes("Dashed"),"stale schematic legend");
  await until(() => caches.match(path), "service worker saved shape after first use");
  Object.defineProperty(navigator, "onLine", {configurable:true,get:() => false});
  // Bypass the in-memory snapshot loader, allowing the Worker to serve the same immutable bytes.
  const saved = await (await fetch(path)).json();
  check(saved.geometry.type === "MultiLineString", "offline cached route missing");
  return {parts,servedOffline:true};
}
try { await fetch("/__result", {method:"POST",body:JSON.stringify(await audit())}); }
catch (e) { await fetch("/__result",{method:"POST",body:JSON.stringify({error:e.stack || String(e)})}); }
