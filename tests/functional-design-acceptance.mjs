const NativeDate = Date;
let clock = NativeDate.parse("2026-12-15T16:05:00+08:00");
window.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
};
const every = window.setInterval;
let refresh;
window.setInterval = (fn, ms, ...args) => {
  if (ms === 60000) refresh = fn;
  return every(fn, ms, ...args);
};
const q = selector => document.querySelector(selector);
const check = (value, message) => { if (!value) throw Error(message); };
async function until(predicate, message) {
  const deadline = performance.now() + 8500;
  while (!predicate()) {
    if (performance.now() > deadline) throw Error(message + " " + location.hash);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
function change(selector, value, type = "change") {
  const field = q(selector);
  field.value = value;
  field.dispatchEvent(new Event(type, {bubbles: true}));
}
async function audit() {
  await until(() => q("#nearby-next"), "initial city schedule");
  const setup = q("#home-point-open");
  const pickup = q("#nearby-next");
  const setupBox = setup.getBoundingClientRect();
  const pickupBox = pickup.getBoundingClientRect();
  check(setupBox.height && pickupBox.height && (setup.compareDocumentPosition(pickup) & Node.DOCUMENT_POSITION_FOLLOWING),
    "Set home must precede the example pickup in reading order");
  const layout = setupBox.right < pickupBox.left ? "columns" : "stacked";
  if (layout === "stacked") check(setupBox.bottom < pickupBox.top, "Set home is buried below an unpinned stop");
  check(q("#nearby-next .nearby-when small").textContent === "Timed drop-off", "facility needs a label above its hours");
  check(!localStorage.getItem("tw-guide-lang"), "opening a link overwrote the language preference");
  localStorage.setItem("tw-guide-home-point", JSON.stringify({area:"taipei",district:"信義區",lat:25.033964,lon:121.564472}));
  location.hash = "home?area=taipei&district=信義區&lang=en";
  await until(() => q("#nearby-next [data-distance]"), "pinned pickup");
  const preview = [...document.querySelectorAll("#home-nearby-results [data-stop-id]")].map(row => row.dataset.stopId);
  check(q("#nearby-next [data-priority=reminder]") && q("#nearby-full").textContent.includes("800"), "preview lacks lead action or range");
  q("#nearby-full").click();
  await until(() => q("#nearby-distance"), "expanded timetable");
  const radius = Number(q("#nearby-distance").value);
  const listed = new Set([...document.querySelectorAll("#home-nearby-results [data-stop-id]")].map(row => row.dataset.stopId));
  check(q("#home-nearby-results [data-stop-id]").dataset.stopId === preview[0] &&
    document.querySelectorAll('#home-nearby-results [data-stop-id="' + preview[0] + '"]').length === 1,
    "the featured stop should be first and appear only once");
  check(preview.every(id => listed.has(id)), "nearby list dropped a preview stop");
  check(scrollY < 2, "full list did not open at filters");
  location.hash = "guide?area=taipei&lang=en&item=newspaper&query=newspaper";
  await until(() => q("#answer a.primary"), "newspaper handoff");
  const primary = q('#answer a[href^="#trucks"]');
  check(primary.classList.contains("primary") && primary.hash.includes("date=2026-12-18") && primary.hash.includes("item=newspaper"), "wrong paper pickup date");
  primary.click();
  await until(() => q("#listing article"), "no matches for first date");
  check(q("#date").value === "2026-12-18" && q("#clear-item-filter").textContent.includes("Newspaper"), "missing scope");
  q("#place-filters").open = true;
  q("#stream input[value=general]").click();
  check(!q("#clear-item-filter") && !location.hash.includes("days=") && !location.hash.includes("item="), "stale item filter");
  change("#date", "");
  check(q("#date-error").textContent && q("#date").value === "2026-12-18", "invalid date lost last timetable");
  change("#date", "2026-12-15");
  change("#date", "2026-12-18");
  change("#place-query", "中山", "input");
  const count = Number(q("#stop-count").textContent.replaceAll(",", ""));
  check(count && !decodeURIComponent(location.hash).includes("中山"), "empty or shared transient search");
  const ids = () => [...document.querySelectorAll("#listing [data-save]")].map(b => b.dataset.save).join(",");
  const expected = ids();
  if (!q("#stop-list-details").open) q("#show-list").click();
  q("#listing summary").click();
  const track = () => q("#listing details[open] [data-track-pickup]");
  const stop = track().hash;
  track().focus();
  clock += 60000;
  refresh();
  check(track()?.hash === stop && document.activeElement === track(), "refresh interrupted the chosen stop");
  q("#listing [data-save]").click();
  q("#saved").click();
  const saved = ids();
  check(saved && !saved.includes(","), "saved filter lost the stop");
  const marker = () => q("#place-map [data-stop-id]");
  await until(marker, "selected marker");
  marker().dispatchEvent(new MouseEvent("click", {bubbles:true}));
  const popup = () => q(".leaflet-popup [data-track-pickup]");
  await until(popup, "selected pickup popup");
  const mapPoint = () => [marker().getBoundingClientRect().x - q("#place-map").getBoundingClientRect().x,
    marker().getBoundingClientRect().y - q("#place-map").getBoundingClientRect().y];
  await new Promise(resolve => setTimeout(resolve, 400));
  const pin = mapPoint();
  for (const lang of ["zh-Hant-TW", "en"]) {
    q("#language").click();
    await until(() => document.documentElement.lang === lang && popup() && marker(), "restore map selection");
    check(q("#place-query").value === "中山" && q("#date").value === "2026-12-18" &&
      q("#stream input:checked").value === "general" && ids() === saved && track() && q("#stop-list-details").open &&
      q("#place-filters").open && q("#saved").getAttribute("aria-pressed") === "true", "language switch reset active filters");
    check(mapPoint().every((n, i) => Math.abs(pin[i] - n) < 3), "language switch moved map");
  }
  q("#saved").click();
  check(ids() === expected, "restored search changed result IDs");
  track().click();
  await until(() => q(".pickup-nav a"), "open selected pickup");
  q(".pickup-nav a").click();
  await until(() => q("#stop-list-details")?.open && track(), "return to search");
  check(q("#place-query").value === "中山" && ids() === expected, "lost results on return from tracking");
  localStorage.setItem("tw-guide-area", JSON.stringify("new-taipei"));
  localStorage.setItem("tw-guide-home-district-new-taipei", JSON.stringify("板橋區"));
  location.hash = stop.replace("lang=en", "lang=zh-Hant-TW");
  await until(() => q(".pickup-nav a") && document.documentElement.lang === "zh-Hant-TW", "shared stop");
  const homeUrl = q("#brand").hash;
  q(".pickup-nav a").click();
  await until(() => q("#date") && !q(".pickup-nav"), "back from shared pickup");
  check(q("#brand").hash === homeUrl, "Home destination changed after returning to map");
  q("#brand").click();
  await until(() => !q("#home-page").hidden && q("#area-place").textContent.includes("Banqiao"), "shared link replaced saved home");
  check(document.documentElement.lang === "en", "shared stop changed saved language");
  return {count, radius, saved, layout};
}
try {
  await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (e) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: e.stack || e.message})});
}
