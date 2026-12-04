const one = selector => document.querySelector(selector);
const check = (condition, message) => { if (!condition) throw Error(message); };
async function until(test, message) {
  const expires = performance.now() + 10000;
  while (!test()) {
    if (performance.now() > expires) throw Error("Timed out waiting for " + message);
    await new Promise(done => setTimeout(done, 20));
  }
}
async function audit() {
  const guide = await (await fetch("/data/guide.json")).json();
  const partial = guide.areas.find(a => a.schedule_partial && a.schedule_source && a.id !== "kaohsiung");
  const snapshot = async area => (await (await fetch("/data/snapshots/" + area.schedule_source + ".json")).json()).records;

  location.hash = "trucks?area=hsinchu-city&district=東區&lang=en&date=2026-12-07";
  await until(() => one("#listing [data-track-pickup]"), "address-only Hsinchu City list");
  check(one("#district").disabled && one("#stop-list-details").open && !one("#place-map"), "Citywide list hidden or misleading map visible");
  one("#listing [data-track-pickup]").click();
  await until(() => one(".pickup-order [aria-current]"), "Hsinchu stop order");
  check(one(".pickup-map").hidden && !one(".city-estimate"), "Missing coordinates treated as live geometry");

  location.hash = "trucks?area=taichung&lang=en&district=&date=2026-12-07";
  await until(() => one("#listing [data-track-pickup]"), "Taichung point timetable");
  check(!one("#listing [data-route]"), "Street pickup window offers an unverified route");
  one("#listing [data-track-pickup]").click();
  await until(() => one(".pickup-preview [data-preview-date]"), "Taichung pickup");
  check(!one(".pickup-order") && one(".pickup-map").hidden, "Street pickup has an invented stop sequence");

  check(partial, "No reviewed municipality in the bundle");
  const published = await snapshot(partial);
  const row = published.find(r => r.source_url && !Number.isFinite(r.lat));
  check(row, "Reviewed route has no address-only visit and source link");
  location.hash = "trucks?" + new URLSearchParams({area: partial.id, date: "2026-12-07", stop: row.id, lang: "en"});
  await until(() => one(".pickup-preview h1")?.textContent === row.addr, "reviewed municipal timetable");
  check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === row.source_url), "Visit source missing");
  check(!one(".pickup-map").offsetHeight, "Blank map shown");
  const county = guide.areas.find(a => a.id === "chiayi-county");
  const segment = (await snapshot(county)).find(r => r.visit_kind === "segment" && r.district === "朴子市" && r.sequence === 2);
  check(segment, "Puzi street segment missing");
  location.hash = "trucks?" + new URLSearchParams({area: county.id, date: "2026-12-07", stop: segment.id, stream: "general", lang: "en"});
  await until(() => one(".pickup-preview h1")?.textContent === segment.addr, "Puzi segment");
  check(one(".pickup-time span").textContent === "Scheduled passage" && one(".pickup-preview header").textContent.includes("Segment 2") &&
    one(".pickup-order [aria-current]")?.value === 2, "Published passage misrepresented as a point arrival");
  return {reviewed: partial.id, hsinchu: true, taichung: true, puzi: true};
}
try { await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())}); }
catch (error) { await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})}); }
