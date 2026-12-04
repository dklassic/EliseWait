import {pickupUrl} from "./stop-schedules.js";
const q = s => document.querySelector(s);
async function wait(check) {
  const end = performance.now() + 7000;
  while (!check()) {
    if (performance.now() > end) throw Error(String(check));
    await new Promise(done => setTimeout(done,20));
  }
}
async function run() {
  await wait(() => q("#query") && !q("#query").disabled);
  const Original = Date, now = Original.parse("2026-12-04T11:00:00+08:00");
  window.Date = class extends Original {constructor(...args){super(...(args.length?args:[now]));} static now(){return now;}};
  const {records} = await (await fetch("data/snapshots/tainan-stop-schedule.json")).json();
  const row = records.find(v => v.id === "新營區-273-39");
  location.hash = pickupUrl("tainan",row,"2026-12-04","general");
  await wait(() => q("[data-tainan-stop-status] a"));
  const link = new URL(q("[data-tainan-stop-status] a").href);
  if (q(".pickup-preview h1").textContent !== "富強街65號" || link.searchParams.get("seq") !== "9778" ||
      !q("[data-tainan-stop-status]").textContent.includes("已到達")) throw Error("Wrong municipal card");
  location.hash = pickupUrl("tainan",row,"2026-12-11","general");
  await wait(() => q("[data-preview-date]")?.value === "2026-12-11");
  if (q("[data-tainan-stop-status]")) throw Error("Future Friday offered today's city status");
  const other = records.find(v => v.id === "新營區-280-52");
  location.hash = pickupUrl("tainan", other, "2026-12-04", "general");
  await wait(() => q("[data-tainan-stop-status]")?.textContent.includes("新營-08"));
  const second = new URL(q("[data-tainan-stop-status] a").href);
  if (second.searchParams.get("seq") !== "12656" || second.searchParams.get("keywordaddr") !== other.addr)
    throw Error("Route 8 city map or stop identity changed");
  return {stops: [link, second].map(url => url.searchParams.get("seq"))};
}
try { await fetch("/__result", {method:"POST",body:JSON.stringify(await run())}); }
catch (e) { await fetch("/__result", {method:"POST",body:JSON.stringify({error:e.stack||String(e)})}); }
