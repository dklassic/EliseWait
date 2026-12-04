const check = (ok, label) => { if (!ok) throw Error(label); };
const q = selector => document.querySelector(selector);
async function wait(ready) {
  for (let i=0; i<800; i++) {
    const value=ready();
    if (value) return value;
    await new Promise(done=>setTimeout(done,15));
  }
  throw Error("Timed out: " + ready);
}
async function run() {
  const directory = await wait(()=>q("[data-route-directory]"));
  directory.open = true;
  const search = await wait(()=>directory.querySelector("input"));
  search.value = "竹北市 十興路292巷";
  search.dispatchEvent(new Event("input"));
  const stop = await wait(()=>directory.querySelector("[data-ministry-visit]"));
  check(directory.querySelector("[data-ministry-cards]").open && stop.textContent==="十興路292巷", "Address search did not expose the exact stop");
  stop.click();
  await wait(()=>q(".pickup-preview h1")?.textContent==="十興路292巷");
  check(q("[data-published-materials] tbody")?.children.length===3, "No full source material table");
  const source = "https://hwms.moenv.gov.tw/dispCore/pmCustom/Route_Cont.aspx?dbid=7552653677";
  check(q("[data-ministry-source]").href===source && q("[data-preview-date]").value==="2026-12-11", "Wrong stop reference or date");
  const general = [...document.querySelectorAll(".pickup-materials a")].find(a=>new URLSearchParams(a.hash.split("?")[1]).get("stream")==="general");
  general.click();
  await wait(()=>q(".pickup-time span")?.textContent==="Scheduled time for this material");
  check(q(".pickup-time strong").textContent==="06:30","Wrong Friday time");
  const dateInput=q("[data-preview-date]");
  dateInput.value="2026-12-13";
  dateInput.dispatchEvent(new Event("change"));
  await wait(()=>q(".pickup-preview").textContent.includes("outside the published schedule"));
  check(!q(".pickup-time strong,.city-estimate,.app-estimate"),"A pickup time was shown for an unserved day");
  q(".pickup-preview nav a").click();
  await wait(()=>q(".pickup-preview h1")?.textContent==="十興路302巷");
  check(!q("[data-published-materials]") && q("[data-ministry-source]").href.endsWith("7452653689"), "Adjacent stop inherited material days");

  const guide=await (await fetch("/data/guide.json")).json();
  for (const a of guide.areas) {
    const entries=await (await fetch("/data/snapshots/ministry-routes-"+a.id+".json")).json();
    const r=entries.find(r=>r[6]?.some(c=>c[4]?.materials));
    const c=r[6].find(c=>c[4]?.materials);
    location.hash="trucks?"+new URLSearchParams({area:a.id,lang:"en",date:"2026-12-11",stop:"ministry-"+r[4]+"-"+c[3]});
    await wait(()=>q("[data-ministry-source]")?.href.endsWith("="+c[3]) && q(".pickup-preview h1")?.textContent===c[1]);
    check(!q(".tracker-vehicle,.city-estimate,.app-estimate"),"Unexpected live marker in "+a.id);
  }
  location.hash="trucks?area=penghu&stop=ministry-6351475096-7850518748&date=2026-12-11&lang=en";
  await wait(()=>q("[data-local-pickup]") && q(".pickup-preview h1")?.textContent.includes("雅輪"));
  check(!q(".pickup-time strong") && q(".pickup-preview").textContent.includes("revised or qualified"),"Conflicting national time overrode the local timetable");
  q("[data-local-pickup]").click();
  await wait(()=>q(".pickup-preview h1")?.textContent.includes("雅輪") && !q("[data-ministry-source]"));
  check(!q(".pickup-time strong")?.textContent.startsWith("17:56"),"Opened obsolete time");
  location.hash="trucks?area=kinmen&stop=ministry-6091450028-7552653677&date=2026-12-11&lang=en";
  await wait(()=>q(".pickup-preview")?.textContent.includes("missing from the current directory"));
  return {checked:guide.areas.length};
}
try { await fetch("/__result",{method:"POST",body:JSON.stringify(await run())}); }
catch (error) { await fetch("/__result",{method:"POST",body:JSON.stringify({error:error.stack || String(error)})}); }
