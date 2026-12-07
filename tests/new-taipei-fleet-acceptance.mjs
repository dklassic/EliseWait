const one = selector => document.querySelector(selector);
async function wait(fn) {
  for (let n=0; n<500; n++) {
    if (fn()) return;
    await new Promise(done => setTimeout(done,20));
  }
  throw Error("Missing resident fleet view: " + fn);
}
async function audit() {
  await wait(()=>one("#query") && !one("#query").disabled);
  const NativeDate = Date, now = NativeDate.parse("2026-12-04T18:58:00+08:00");
  window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  location.hash = "trucks?area=new-taipei&stop=234038-10&date=2026-12-04&stream=general&lang=en";
  await wait(()=>one("[data-fleet-route]")?.textContent.includes("234038"));
  one("[data-fleet-route]").click();
  await wait(()=>one(".tracker-heading h2")?.textContent==="Truck route 234038" && one("#live-list")?.textContent.includes("TEST-ONE"));
  if (one("#live-list").textContent.includes("TEST-TWO") || !one("#live-list").textContent.includes("民樂街")) throw Error("Wrong line in report list");
  await wait(()=>one("#stop-list-details [data-track-pickup]"));
  const visitLinks = [...document.querySelectorAll("#stop-list-details [data-track-pickup]")];
  if (!visitLinks.every(link=>new URLSearchParams(link.hash.split("?")[1]).get("line")==="234038")) throw Error("Timetable includes another line");
  one('#stream input[value="recycling"]').click();
  await wait(()=>one("#live-box").textContent.includes("apply to general garbage") && !one("#live-list"));
  one('#stream input[value="general"]').click();
  await wait(()=>one("#live-list")?.textContent.includes("TEST-ONE"));
  one("[data-all-truck-routes]").click();
  await wait(()=>one("#live-list")?.textContent.includes("TEST-ONE") && one("#live-list").textContent.includes("TEST-TWO"));
  const route = [...document.querySelectorAll("#live-list [data-vehicle-route]")].find(a=>a.textContent==="234038");
  if (!route) throw Error("Citywide reporting vehicle does not link to its line");
  route.click();
  await wait(()=>one(".tracker-heading h2")?.textContent==="Truck route 234038" && one("#live-list")?.textContent.includes("TEST-ONE"));
  location.hash = "trucks?area=new-taipei&stop=234038-10&date=2026-12-05&stream=general&lang=en";
  await wait(()=>one(".pickup-preview h1")?.textContent.includes("民樂街"));
  if (one("[data-fleet-route]")) throw Error("Future pickup displayed current vehicle link");
  return {routes:2};
}
try { await fetch("/__result",{method:"POST",body:JSON.stringify(await audit())}); }
catch (error) { await fetch("/__result",{method:"POST",body:JSON.stringify({error:String(error.stack || error)})}); }
