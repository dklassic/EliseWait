import {pickupUrl} from "./stop-schedules.js";
const sel = q=>document.querySelector(q);
const wait = async (check,hint)=>{const end=performance.now()+6000;while (!check()){
  if(performance.now()>end)throw Error(hint);await new Promise(done=>setTimeout(done,20));
}};
const check=(condition,hint)=>{if(!condition)throw Error(hint)};
async function run(){
  await wait(()=>sel("#query")&&!sel("#query").disabled,"startup");
  const D=Date,now=D.parse("2026-12-04T18:15:00+08:00");
  window.Date=class extends D{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
  const guide=await (await fetch("data/guide.json")).json(),a=guide.areas.find(r=>r.id==="hsinchu-city");
  const {records}=await (await fetch("data/snapshots/"+a.schedule_source+".json")).json();
  const find=async(row,date,stream)=>{
    location.hash=pickupUrl(a.id,row,date,stream);
    await wait(()=>sel(".pickup-preview h1")?.textContent===row.addr,row.addr);
  };
  for(const ref of a.official_stop_status.stops){
    const row=records.find(r=>r.id===ref.id);
    await find(row,"2026-12-04","general");
    await wait(()=>sel("[data-hsinchu-stop-status] a")?.href===ref.url,"exact municipal stop card");
    check(!sel(".tracker-vehicle,.city-estimate,.app-estimate"),"External handoff created a local estimate");
    check([...sel(".pickup-preview .source-line").querySelectorAll("a")].some(link=>link.href===a.official_stop_status.source_url),"missing timetable source");
  }
  const row=records.find(r=>r.id===a.official_stop_status.stops[0].id);
  await find(row,"2026-12-06","general");
  await wait(()=>!sel("[data-hsinchu-stop-status]")&&sel(".pickup-preview")?.textContent.includes("outside its published schedule"),"unscheduled Sunday");
  return {cards:a.official_stop_status.stops.length};
}
try{await fetch("/__result",{method:"POST",body:JSON.stringify(await run())});}
catch(error){await fetch("/__result",{method:"POST",body:JSON.stringify({error:String(error.stack||error)})});}
