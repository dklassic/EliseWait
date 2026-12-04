const section = () => document.querySelector("#places:not([hidden]) [data-junction-lookup]");
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(test) {
  for (let i = 0; i < 200; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error("Timed out: " + test);
}

async function audit() {
  const target = "#trucks?area=taoyuan&stop=moenv-H32020001-1-734b26d735b3&lang=en&date=2026-12-11";
  const county = "<countyItems><countyItem><countyname>桃園市</countyname><countycode>H</countycode></countyItem></countyItems>";
  const town = "<townItems><townItem><townname>中壢區</townname><towncode01>H03</towncode01></townItem></townItems>";
  const calls = [];
  let mode = "outage", pending, aborted = false;
  const upstream = window.fetch.bind(window);
  window.fetch = async (resource, options) => {
    const address = new URL(resource, location.href);
    if (address.origin !== "https://api.nlsc.gov.tw") return upstream(resource, options);
    const path = decodeURIComponent(address.pathname);
    calls.push(path);
    check(options.credentials === "omit" && options.referrerPolicy === "no-referrer", "External lookup included browser context");
    if (mode === "outage") return new Response("", {status:503});
    if (mode === "pending") return new Promise((resolve, reject) => {
      pending = true;
      options.signal.addEventListener("abort", () => { aborted = true; reject(new DOMException("Aborted", "AbortError")); });
    });
    if (mode === "ministry") {
      if (path === "/other/ListCounty") return new Response(county.replace("桃園市","新竹縣").replace(">H<",">J<"));
      if (path === "/other/ListTown1/J") return new Response(town.replace("中壢區","竹北市").replace("H03","J01"));
      const roads = ["文田街","三民路"];
      const first = roads.indexOf(path.split("/").pop());
      check(first >= 0, "Unexpected Ministry road lookup");
      return new Response("<crossRoads><crossRoad><name>"+roads[1-first]+"</name><x>121.01538445055584</x><y>24.83290395081769</y></crossRoad></crossRoads>");
    }
    if (path === "/other/ListCounty") return new Response(county);
    if (path === "/other/ListTown1/H") return new Response(town);
    const first = path === "/idc/ListRoadCross/H/H03/榮民路";
    check(first || path === "/idc/ListRoadCross/H/H03/新中北路", "Unexpected road query");
    const cross = first ? "新中北路" : "榮民路";
    const row = x => "<crossRoad><name>" + cross + "</name><x>" + x + "</x><y>24.95692058623666</y></crossRoad>";
    const items = mode === "one-sided" && first ? "" : mode === "ambiguous" ? row(121.2591701) + row(121.25917207326992) :
      row(mode === "outside" ? 120 : 121.25917207326992);
    return new Response("<crossRoads>" + items + "</crossRoads>");
  };
  async function openTarget() {
    location.hash = "#guide?area=taoyuan&lang=en";
    await until(() => !section());
    location.hash = target;
    await until(() => section()?.querySelector("button"));
  }
  await openTarget();
  check(calls.length === 0, "The app contacted the mapping service before activation");
  const button = () => section().querySelector("button");
  button().click();
  await until(() => section().textContent.includes("temporarily unavailable") && !button().disabled);
  mode = "success";
  button().click();
  await until(() => section().querySelector("a"));
  const link = section().querySelector("a");
  check(new URL(link.href).searchParams.get("destination") === "24.95692058623666,121.25917207326992", "Incorrect destination");
  check(!document.querySelector(".pickup-map").hidden && !document.querySelector(".city-estimate"), "Reference map or timetable state incorrect");
  check(section().querySelector("a:last-child").href === "https://data.gov.tw/dataset/167920", "Missing survey source");
  check(calls.length === 5 && calls.some(p => p.endsWith("榮民路")) && calls.some(p => p.endsWith("新中北路")), "Missing two-way evidence");
  for (mode of ["one-sided", "ambiguous", "outside"]) {
    await openTarget();
    button().click();
    await until(() => section().textContent.includes("could not be confirmed"));
    check(!section().querySelector("a"), "Uncertain junction produced a walking destination");
  }
  mode = "pending";
  await openTarget();
  button().click();
  await until(() => pending);
  location.hash = "#guide?area=taoyuan&lang=en";
  await until(() => aborted && !section());
  mode = "ministry";
  const previous = calls.length;
  location.hash = "#trucks?area=hsinchu-county&stop=ministry-6471449788-7452646587&lang=en&date=2026-12-11";
  await until(() => section()?.querySelector("button"));
  check(document.querySelector(".pickup-preview h1").textContent === "文田街與三民路交叉路口" && calls.length === previous, "Ministry selected stop or lookup activation changed");
  button().click();
  await until(() => section().querySelector("a"));
  check(new URL(section().querySelector("a").href).searchParams.get("destination") === "24.83290395081769,121.01538445055584", "Wrong Ministry junction");
  check(!document.querySelector(".pickup-map").hidden && !document.querySelector(".tracker-vehicle,.city-estimate,.app-estimate"), "Ministry reference shown as live tracking");
  return {verified:true};
}
try { await fetch("/__result", {method:"POST", body:JSON.stringify(await audit())}); }
catch (error) { await fetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack || String(error)})}); }
