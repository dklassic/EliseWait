const one = selector => document.querySelector(selector);
async function until(fn, description) {
  const started = performance.now();
  while (!fn()) {
    if (performance.now() - started > 7000) throw Error("Missing " + description);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
async function audit() {
  await until(() => one("#query") && !one("#query").disabled, "startup");
  const recorded = await (await fetch("/__case")).json();
  const Clock = Date;
  let now = Clock.parse(recorded.receipts[Number(recorded.warm)]) + 100;
  window.Date = class extends Clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  location.hash = "trucks?" + new URLSearchParams({area: "new-taipei", lang: "en", date: recorded.date,
    stop: recorded.target, stream: "general"});
  await until(() => one(".pickup-map .tracker-vehicle"), "first municipal position");
  const first = one("[data-preview-live]").textContent;
  if (!first.includes("FIELD-REPLAY")) throw Error("Missing city-reported truck");
  if (!recorded.warm) {
    if (first.includes("stops remaining")) throw Error("A single fix inferred progression");
    now = Clock.parse(recorded.receipts[1]) + 100;
    document.dispatchEvent(new Event("visibilitychange"));
  }
  await until(() => one("[data-preview-live]")?.textContent.includes(recorded.remaining + " stops remaining"), "published sequence progress");
  const recent = one("[data-recent-positions]");
  if (recent.hidden || recent.querySelectorAll("li").length !== 2 ||
      recent.querySelectorAll("time")[0].textContent === recent.querySelectorAll("time")[1].textContent)
    throw Error("Missing distinct times for the two reported truck positions");
  if (one(".city-estimate,.app-estimate")) throw Error("Field replay inferred an arrival");
  if (!one(".pickup-order [aria-current] a")?.hash.includes("stop=" + recorded.target)) throw Error("Selected visit changed");
  // Xindian 231012 is approved on its 43-stop Friday variant. This target also
  // runs on Tuesday, but Tuesday has a different 42-stop sequence.
  now = Clock.parse("2026-12-08T13:56:15+08:00");
  location.hash = "trucks?" + new URLSearchParams({area: "new-taipei", lang: "en", date: "2026-12-08",
    stop: "231012-13", stream: "general"});
  await until(() => one("[data-preview-date]")?.value === "2026-12-08" &&
    one('.pickup-order [aria-current] a')?.hash.includes("stop=231012-13"), "Tuesday variant");
  if (!one("[data-recent-positions]").hidden || one(".pickup-map .tracker-vehicle")) throw Error("A different weekday's route showed a live truck");
  return {linked: true};
}
try {
  await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
