const check = (condition, message) => { if (!condition) throw Error(message); };
const one = selector => document.querySelector(selector);
async function until(predicate, message) {
  const end = performance.now() + 8000;
  while (!predicate()) {
    if (performance.now() > end) throw Error("Timed out waiting for " + message);
    await new Promise(done => setTimeout(done, 20));
  }
}
async function audit() {
  await until(() => one("#query") && !one("#query").disabled, "startup");
  const Clock = Date;
  let now = Clock.parse("2026-12-04T12:57:15+08:00");
  window.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const selected = "trucks?area=new-taipei&lang=en&date=2026-12-04&stop=234078-20&stream=";
  location.hash = selected + "general";
  await until(() => one(".pickup-map .tracker-vehicle"), "the observed New Taipei truck");
  check(one("[data-preview-live]").textContent.includes("TEST-RELAY") && one("[data-preview-live]").textContent.includes("12:57:04"),
    "Live panel lacks the plate or observation time");
  check(!one(".city-estimate") && !one(".app-estimate"), "Relay point was shown as an arrival prediction");
  check(one('.pickup-order [aria-current]').textContent.includes("永貞路39巷4弄口"), "Wrong selected visit");
  check(!one("[data-preview-live]").textContent.includes("stops remaining"), "An isolated fix inferred direction");
  now += 5 * 60000;
  document.dispatchEvent(new Event("visibilitychange"));
  await until(() => one("[data-preview-live]")?.textContent.includes("3 stops remaining"), "route progress from the second observation");
  check(!one(".city-estimate,.app-estimate"), "Two observed points produced an unvalidated ETA");
  location.hash = selected + "recycling";
  await until(() => one('.pickup-materials [aria-current]')?.textContent.includes("Recycling"), "stream change");
  check(!one(".pickup-map .tracker-vehicle") && !one("[data-preview-live]").textContent.includes("TEST-RELAY"), "Vehicle leaked between streams");
  location.hash = selected.replace("12-04", "12-07") + "general";
  await until(() => one("[data-preview-date]")?.value === "2026-12-07", "future date");
  check(!one(".pickup-map .tracker-vehicle"), "Future date showed a vehicle");
  return {linked: true};
}
try { await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())}); }
catch (error) { await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})}); }
