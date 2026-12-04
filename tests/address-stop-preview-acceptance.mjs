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

  const hsinchu = guide.areas.find(area => area.id === "hsinchu-city");
  const hsinchuStops = await snapshot(hsinchu);
  location.hash = "trucks?area=hsinchu-city&district=東區&lang=en&date=2026-12-07";
  await until(() => one("#listing [data-track-pickup]") && one("#district")?.value === "東區", "Hsinchu district filter");
  check(!one("#district").disabled && one("#place-map") && one("[data-missing-district]"), "Partial Hsinchu district coverage missing");
  const house = hsinchuStops.find(row => row.addr === "自由路71號" && row.district === "東區");
  location.hash = "trucks?" + new URLSearchParams({area: hsinchu.id, stop: house.id, date: "2026-12-07", lang: "en"});
  await until(() => one(".pickup-preview h1")?.textContent === house.addr, "matched Hsinchu house number");
  check(!one(".pickup-map").hidden && one(".pickup-preview").textContent.includes("approximate house-number location") &&
    [...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === house.point_source_url), "House-number map or provenance missing");
  const unpinned = hsinchuStops.find(row => row.id === "hsinchu-002e2a73d76f7f1af5f9");
  location.hash = "trucks?" + new URLSearchParams({area: hsinchu.id, stop: unpinned.id, date: "2026-12-08", lang: "en"});
  await until(() => one(".pickup-preview h1")?.textContent === unpinned.addr, "unlocated Hsinchu stop");
  check(one(".pickup-order [aria-current]") && one(".pickup-map").hidden && !one(".city-estimate"), "Unlocated visit lost its order or acquired an unsupported map");

  location.hash = "trucks?area=taichung&lang=en&district=&date=2026-12-07";
  await until(() => one("#listing [data-track-pickup]"), "Taichung point timetable");
  check(!one("#listing [data-route]"), "Street pickup window offers an unverified route");
  const taichung = guide.areas.find(a => a.id === "taichung");
  const taichungRows = await snapshot(taichung);
  const mapped = taichungRows.find(row => row.id === "taichung-c09ba17da90a3c587598-1356-1359");
  const noPin = taichungRows.find(row => !Number.isFinite(row.lat));
  for (const row of [mapped, noPin]) {
    location.hash = "trucks?" + new URLSearchParams({area: taichung.id, date: "2026-12-07", stop: row.id, lang: "en"});
    await until(() => one(".pickup-preview h1")?.textContent === row.addr, "Taichung pickup");
    check(!one(".pickup-order") && one(".pickup-map").hidden === (row === noPin), "Street pickup map or order incorrect");
    if (row === mapped) check(one(".pickup-preview").textContent.includes("approximate house-number location") &&
      [...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === row.point_source_url),
      "Taichung address source missing");
  }

  for (const [area, district, addr, id, side] of [
    ["miaoli", "竹南鎮", "維新路116號旁", "moenv-K35020002-101-5328471e588b", "beside it"],
    ["pingtung", "琉球鄉", "三民路104號前", "moenv-T92920001-41-1625e1d76f0e", "in front of it"],
  ]) {
    const authority = guide.areas.find(a => a.id === area);
    const records = await snapshot(authority);
    const catalog = records.find(r => r.id === id)?.point_source_url;
    check(/^https:\/\/data\.gov\.tw\/dataset\/\d+$/.test(catalog), "missing county source");
    location.hash = "trucks?" + new URLSearchParams({area, district, date: "2026-12-07", stream: "general", lang: "en"});
    await until(() => one("#district")?.value === district && one("#place-query"), "county district search");
    const input = one("#place-query");
    input.value = addr;
    input.dispatchEvent(new Event("input", {bubbles: true}));
    const link = () => [...document.querySelectorAll("#listing [data-track-pickup]")].find(a => a.hash.includes(id));
    await until(link, "county stop " + addr);
    link().click();
    await until(() => one(".pickup-preview h1")?.textContent === addr, "county stop preview");
    const destination = new URL(one('.pickup-preview a[href*="maps/dir"]').href).searchParams.get("destination");
    const areaName = guide.areas.find(a => a.id === area).name_zh;
    check(destination === areaName + district + addr, "walking directions lost printed pickup side");
    check(one(".pickup-map.leaflet-container") && one("[data-map-legend]").textContent.includes(side), "house-reference map");
    check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === catalog),
      "county register missing");
    check(!one(".city-estimate, .app-estimate, .tracker-vehicle"), "unverified live map at county reference house");
  }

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
