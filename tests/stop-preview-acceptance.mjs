const one = selector => document.querySelector(selector);
const check = (condition, message) => { if (!condition) throw Error(message); };
async function waitFor(test, message) {
  const start = performance.now();
  while (!test()) {
    if (performance.now() - start > 10000) throw Error("Timed out waiting for " + message);
    await new Promise(done => setTimeout(done, 15));
  }
}

async function audit() {
  const clock = Date;
  let instant = clock.parse("2026-12-07T22:00:00+08:00");
  window.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  };
  // Start from a future date so the exact visit is selectable in the list.
  location.hash = "trucks?area=new-taipei&district=五股區&date=2026-12-10&stream=general&lang=en";
  await waitFor(() => one("#place-query"), "timetable filters");
  const input = one("#place-query");
  input.value = "成泰路1段【明德路口】";
  input.dispatchEvent(new Event("input", {bubbles: true}));
  const article = () => [...document.querySelectorAll("#listing article")].find(el => el.textContent.includes("15:33"));
  await waitFor(() => article()?.querySelector("[data-track-pickup]"), "the later visit at a repeated address");
  article().querySelector("[data-track-pickup]").click();
  const selected = () => one('.pickup-order [aria-current="step"]');
  await waitFor(() => selected()?.value === 50, "the selected sequence");
  const shared = location.hash;
  check(one(".pickup-preview h1").textContent === "成泰路1段【明德路口】", "Wrong stop heading");
  check(one('.pickup-materials [aria-current]')?.textContent.includes("General waste"), "Lost selected stream");
  check(selected().textContent.includes("15:33") && one(".pickup-order").textContent.includes("15:16"), "Merged repeated visits");
  check(one(".pickup-map.leaflet-container"), "Missing scheduled map");
  check(!one(".city-estimate") && !one('[data-preview-elapsed]:not([hidden])'), "Future pickup appeared live or past");

  one("#language").click();
  await waitFor(() => document.documentElement.lang === "zh-Hant-TW" && selected()?.value === 50, "language switch");
  const date = day => {
    const input = one("[data-preview-date]");
    input.value = day;
    input.dispatchEvent(new Event("change", {bubbles: true}));
  };
  date("2026-10-23");
  await waitFor(() => one(".pickup-time")?.textContent.includes("颱風"), "service suspension");
  check(!one(".city-estimate") && selected().value === 50, "Holiday lost the selected stop or showed an estimate");
  date("2026-12-07");
  await waitFor(() => one('[data-preview-elapsed]:not([hidden])'), "past the scheduled arrival");
  check(selected().value === 50, "Late pickup disappeared");
  Object.defineProperty(navigator, "onLine", {value: false, configurable: true});
  window.dispatchEvent(new Event("offline"));
  await waitFor(() => one("[data-preview-live]")?.textContent.includes("離線"), "offline timetable");
  check(selected().value === 50, "Disconnected preview lost its cached visit");
  instant = clock.parse("2026-12-07T15:31:30+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  check(one('[data-relative-window="schedule"]:not([hidden])')?.textContent.includes("2") &&
    one('[data-preview-elapsed]').hidden, "Offline timetable countdown failed to resume after a clock correction");
  location.hash = shared.replace("seq=50", "seq=45");
  await waitFor(() => one(".pickup-preview")?.textContent.includes("Select the stop again"), "changed route selection guard");
  // Reload a clean app page in a separate frame to verify the link works without app memory.
  const frame = document.createElement("iframe");
  frame.src = "/" + shared;
  document.body.append(frame);
  await waitFor(() => frame.contentDocument?.querySelector('.pickup-order [aria-current="step"]')?.value === 50, "share/reload");
  frame.remove();
  return {stop: "248003-50", sequence: 50, time: "15:33"};
}
try {
  await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
