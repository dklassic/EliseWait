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

  location.hash="trucks?area=keelung&stop=ministry-6611441469-7949377034&date=2026-12-11&lang=en";
  await wait(()=>q(".pickup-preview h1")?.textContent==="大同街2號");
  const earlier = q(".pickup-preview nav a");
  check(earlier.textContent.startsWith("Previous listed stop · 1 · "), "Gap before Qidu stop 6 lost its printed numbering");
  earlier.click();
  await wait(()=>q(".pickup-preview nav a")?.textContent==="Next listed stop · 6 · 大同街2號");

  const beigang = "trucks?area=yunlin&stop=ministry-6731492252-7852680042&stream=general&lang=en&date=";
  location.hash = beigang+"2026-12-11";
  await wait(()=>q(".pickup-preview h1")?.textContent==="雲158鄉道");
  check(q(".pickup-time span")?.textContent==="Timetable time for this street segment" && q(".pickup-time strong")?.textContent==="06:35",
    "Street segment presented as a timed arrival at an individual stop");
  check(!q(".pickup-preview nav") && q(".pickup-preview").textContent.includes("Travel order is unconfirmed"), "Unverified travel order on Beigang's fifth morning run");
  location.hash = beigang+"2027-01-08";
  await wait(()=>q(".pickup-preview")?.textContent.includes("This timetable covers 2026."));
  check(!q(".pickup-time strong,[data-ministry-countdown]") && q("[data-local-pickup]"), "Annual timetable advertised a pickup in 2027");
  location.hash="trucks?area=yunlin&stop=ministry-6351466394-7850152542&stream=general&date=2026-12-11&lang=en";
  await wait(()=>q(".pickup-preview h1")?.textContent==="溪美東籬社區");
  check(!q(".pickup-time strong") && q("[data-local-pickup]"), "Disputed Friday advertised a Ministry pickup time");
  q("[data-local-pickup]").click();
  await wait(()=>q(".pickup-preview")?.textContent.includes("published timetables differ on this weekday"));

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
  const sequenceTag = async (seq, address) => {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address)));
    return "row-" + seq + "-" + [...hash.slice(0,6)].map(b=>b.toString(16).padStart(2,"0")).join("");
  };
  const oldTableLink = await sequenceTag(1, "十興路292巷");
  location.hash="trucks?area=hsinchu-county&stop=ministry-6091450028-7552653677&date=2026-12-11&stream=general&days=1&lang=en";
  await wait(()=>q(".pickup-preview")?.textContent.includes("outside the pickup days for the selected item"));
  check(!q(".pickup-time strong,[data-ministry-countdown]") && q("[data-published-materials]"), "Ineligible item date advertised a pickup");
  const itemDate = q("[data-preview-date]");
  itemDate.value = "2026-12-14"; itemDate.dispatchEvent(new Event("change"));
  await wait(()=>q(".pickup-time strong")?.textContent==="06:30");
  check(new URLSearchParams(location.hash.split("?")[1]).get("days")==="1", "Changing service date lost the item filter");
  location.hash="trucks?area=hsinchu-county&stop=ministry-6091450028-"+oldTableLink+"&date=2026-12-11&lang=en";
  await wait(()=>q("[data-ministry-source]")?.href===source && q(".pickup-preview h1")?.textContent==="十興路292巷");
  location.hash="trucks?area=hsinchu-county&stop=ministry-6091450028-row-1-000000000000&date=2026-12-11&lang=en";
  await wait(()=>q(".pickup-preview")?.textContent.includes("missing from the current directory"));
  const tables=await (await fetch("/data/snapshots/ministry-routes-chiayi-county.json")).json();
  const routeTable=tables.find(row=>row[9] && row[6].some(c=>c[4]?.material_days && !c[4]?.prefer_local));
  if (routeTable) {
    const [seq,addr,at,tag]=routeTable[6].find(c=>c[4]?.material_days && !c[4]?.prefer_local);
    location.hash="trucks?"+new URLSearchParams({area:"chiayi-county",stop:"ministry-"+routeTable[4]+"-"+tag,date:"2026-12-11",lang:"en"});
    await wait(()=>q(".pickup-preview h1")?.textContent===addr);
    const link=new URL(q("[data-ministry-source]").href);
    check(link.searchParams.get("ddsPageID")==="LINEINFO" && link.searchParams.get("dbid")===routeTable[4],"Wrong table source");
    check(q(".pickup-time strong")?.textContent===at && q(".pickup-preview").textContent.includes("Stop "+seq),"Wrong named timetable row");
    check(q("[data-published-days]") && q(".pickup-preview").textContent.includes("Route timetable checked"),"Missing weekday provenance");
    check(!q("[data-diagram-source],.city-estimate,.app-estimate") && !q("[data-ministry-countdown]:not([hidden])"),"Route table presented as a diagram or live ETA");
  }
  location.hash="trucks?area=kinmen&stop=ministry-6091450028-7552653677&date=2026-12-11&lang=en";
  await wait(()=>q(".pickup-preview")?.textContent.includes("missing from the current directory"));
  return {checked:guide.areas.length};
}
try { await fetch("/__result",{method:"POST",body:JSON.stringify(await run())}); }
catch (error) { await fetch("/__result",{method:"POST",body:JSON.stringify({error:error.stack || String(error)})}); }
