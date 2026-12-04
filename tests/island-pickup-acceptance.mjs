import {pickupUrl} from "./stop-schedules.js";
const one = selector => document.querySelector(selector);
const check = (condition, label) => { if (!condition) throw Error(label); };
async function until(condition, label) {
  const end = performance.now() + 8000;
  while (!condition()) {
    if (performance.now() > end) throw Error(label + " at " + location.hash);
    await new Promise(done => setTimeout(done, 20));
  }
}
async function audit() {
  await until(() => one("#query") && !one("#query").disabled,"guide startup");
  const {records: kinmen} = await (await fetch("./data/snapshots/kinmen-reviewed-stop-schedule.json")).json();
  const {records: matsu} = await (await fetch("./data/snapshots/lienchiang-reviewed-stop-schedule.json")).json();
  const choose = async (area, row, date) => {
    location.hash = pickupUrl(area,row,date,"general");
    await until(() => one(".pickup-preview h1")?.textContent === row.addr &&
      one("[data-copy-pickup]"),row.addr);
  };
  const back = kinmen.find(r => r.addr === "成功48-4號後方");
  location.hash = "trucks?area=kinmen&district=金湖鎮&date=2026-12-11&stream=general&lang=en";
  await until(() => one("#place-query") && one("#district")?.value === "金湖鎮", "Jinhu timetable");
  const query = one("#place-query");
  query.value = back.addr;
  query.dispatchEvent(new Event("input", {bubbles: true}));
  const match = () => [...document.querySelectorAll("#listing article")].find(el => el.textContent.includes(back.addr));
  await until(() => match()?.querySelector("[data-track-pickup]"), "Jinhu pickup search");
  match().querySelector("[data-track-pickup]").click();
  await until(() => one(".pickup-preview h1")?.textContent === back.addr, "selected Jinhu pickup");
  check(!one(".pickup-map").hidden && one(".pickup-map + .meta").textContent.includes("behind it"),"reference side missing");
  const directions = one('.pickup-preview a[href*="maps/dir"]');
  check(new URL(directions.href).searchParams.get("destination") === "金門縣金湖鎮成功48-4號後方","lost printed pickup side");
  check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === "https://data.gov.tw/dataset/171571"),
    "missing county house-number licence/source");
  const coast = matsu.find(r => r.addr === "介壽公車總站" && r.route_id === "Z20920003");
  await choose("lienchiang",coast,"2026-12-04");
  check(one(".pickup-preview .pickup-time strong")?.textContent === "20:10","Nangan time");
  const port = matsu.find(r => r.addr === "青帆碼頭" && r.route_id === "Z21120002");
  await choose("lienchiang",port,"2026-12-03");
  check(one(".pickup-preview .pickup-time strong")?.textContent === "09:10","Xiju Thursday");
  location.hash = pickupUrl("lienchiang",port,"2026-12-04","general");
  await until(() => one(".pickup-preview .pickup-time small")?.textContent.includes("outside its published schedule") && one(".pickup-preview h1")?.textContent === port.addr,"Friday closure");
  check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === port.days_correction.garbage.source_url),
    "missing township weekday notice");
  check(!one(".tracker-vehicle, .city-estimate, .app-estimate"),"unsupported live status");
  for (const [addr, oldTime, departure] of [
    ["塘岐村復興路口", "19:24", "19:23"], ["上村", "19:35", "19:33"],
    ["坂里村", "19:45", "19:38"], ["白沙村", "19:50", "19:45"],
  ]) {
    const stop = matsu.find(r => r.addr === addr && r.route_id === "Z21020001");
    await choose("lienchiang", {...stop, time: oldTime}, "2026-12-04");
    check(one(".pickup-time strong").textContent === departure &&
      one(".pickup-time span").textContent.includes("Scheduled departure") &&
      !one(".pickup-time [data-relative-window]"), "old Beigan link still promises arrival at " + addr);
    check([...one(".pickup-preview .source-line").querySelectorAll("a")].some(a => a.href === stop.departure_source_url),
      "missing Beigan departure notice");
  }
  for (const addr of ["定點回收站", "后沃村"]) {
    const stop = matsu.find(r => r.addr === addr && r.route_id === "Z21020001");
    location.hash = pickupUrl("lienchiang", stop, "2026-12-04", "general");
    await until(() => one(".pickup-preview h1")?.textContent === addr &&
      one(".pickup-preview [role=status]")?.textContent.includes("unconfirmed"), "withdrawn Beigan time");
    check(!one(".pickup-time") && !one(".pickup-preview").textContent.includes(stop.time), "superseded Beigan minute");
  }
  return {kinmen:kinmen.length, lienchiang:matsu.length, mapped:kinmen.filter(r => Number.isFinite(r.lat)).length};
}
try { await fetch("/__result",{method:"POST",body:JSON.stringify(await audit())}); }
catch (error) { await fetch("/__result",{method:"POST",body:JSON.stringify({error:error.stack || String(error)})}); }
