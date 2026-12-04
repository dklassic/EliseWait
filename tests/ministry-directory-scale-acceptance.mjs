const q = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function wait(read) {
  for (let i = 0; i < 400; i++) {
    const found = await read();
    if (found) return found;
    await new Promise(done => setTimeout(done, 20));
  }
  throw Error("Missing " + read);
}
function dateChange(value) {
  const input = q("[data-preview-date]");
  input.value = value;
  input.dispatchEvent(new Event("change"));
}
async function run() {
  const directory = await wait(() => q("[data-route-directory]"));
  directory.open = true;
  const field = await wait(() => q("[data-directory-query]"));
  const search = value => { field.value = value; field.dispatchEvent(new Event("input")); };
  check(q("[data-directory-list]").children.length === 25 && !q("[data-ministry-visit]"), "Collapsed routes rendered their stops");
  const details = q("[data-ministry-cards]");
  details.open = true;
  const list = await wait(() => details.querySelector("ol:has(li)"));
  check(list.children.length === 25, "Long route did not page stops");
  const more = details.querySelector("[data-more-stops]");
  more.click();
  check(list.children.length === 50 && document.activeElement === list.children[25].querySelector("a"),
    "Stop paging lost keyboard focus");
  more.click(); more.click();
  check(list.children.length === 80 && more.hidden && list.lastElementChild.value === 80, "Incomplete published route sequence");
  search("empty route");
  const statuses = [...document.querySelectorAll("[data-diagram-status]")];
  check(statuses.length === 6 && new Set(statuses.map(s => s.textContent)).size === 6 &&
    statuses.some(s => s.textContent.includes("no route details or stops filled in")) &&
    statuses.every(s => s.nextElementSibling?.href.includes("ddsPageID=LINEPIC")), "Empty diagram reasons or source links missing");
  search("新竹縣竹北市台光路５０號");
  await wait(() => q("[data-ministry-visit]"));
  check(q("[data-directory-list]").children.length === 2 &&
    [...document.querySelectorAll("[data-ministry-cards]")].every(el => el.open && el.querySelectorAll("li").length === 1),
    "An address shared by two routes was lost");
  search("qa32 新竹縣竹北市台光路５０號");
  const link = await wait(() => q("[data-ministry-visit]"));
  const result = link.closest("li"), selected = new URLSearchParams(link.hash.split("?")[1]);
  check(result.value === 50 && result.querySelector("time")?.textContent === "19:30", "Missing published sequence or diagram time");
  check(selected.get("stop") === "ministry-990031-1031050" && selected.get("stream") === "recycling" &&
    selected.get("date") === "2026-12-11", "Shareable stop reference lost its service selection");
  link.click();
  await wait(() => q(".pickup-preview h1")?.textContent === "臺光路50號");
  check(q("[data-diagram-only]")?.textContent.includes("Material-specific collection days are unverified") &&
    q(".pickup-time strong")?.textContent === "19:30" && q(".pickup-preview").textContent.includes("Stop 50"),
    "Diagram-only time was presented as a material timetable");
  check(q("[data-diagram-source]")?.href.endsWith("LINEPIC&dbid=990031") &&
    q("[data-ministry-source]")?.href.endsWith("dbid=1031050") &&
    q(".pickup-preview .source-line time")?.textContent === "2026-12-03", "Diagram provenance or source edition changed");
  check(q("[data-operator-lookup]")?.href === "https://www.gup.com.tw/garbageMap/" && q("[data-copy-pickup]") &&
    q(".pickup-preview nav")?.querySelectorAll("a").length === 2, "Missing local operator, share or neighbouring stops");
  check(!q("[data-published-materials],.tracker-vehicle,.city-estimate,.app-estimate") && q("[data-ministry-countdown]")?.hidden,
    "Unverified service acquired a material countdown or live status");
  const date = q("[data-preview-date]");
  date.value = "2026-12-13"; date.dispatchEvent(new Event("change"));
  await wait(() => q("[data-diagram-only]") && q(".pickup-preview nav a:last-child")?.hash.includes("date=2026-12-13"));
  check(q(".pickup-time strong").textContent === "19:30" && !q("[data-published-materials]"), "Changing the date assigned collection days");
  q(".pickup-preview nav a:last-child").click();
  await wait(() => q("[data-published-days]"));
  check(!q(".pickup-time strong") && q(".pickup-preview").textContent.includes("outside the published schedule") &&
    q("[data-published-days] tbody").rows[0].cells[1].textContent === "Mo", "Material weekdays did not exclude Sunday");
  dateChange("2026-12-14");
  await wait(() => q(".pickup-time strong")?.textContent === "19:30");
  check(q(".pickup-time span").textContent.includes("Ministry route diagram") && q("[data-published-days] thead tr").cells.length === 2 &&
    q("[data-material-days-source]").href.endsWith("dbid=990031") && q(".source-line").textContent.includes("2026-11-30") &&
    !q("[data-diagram-only],[data-published-materials]"), "Route weekdays were represented as timed stop-level details");
  q('.pickup-materials a[href*="stream=general"]').click();
  await wait(() => q('.pickup-materials a[aria-current][href*="stream=general"]'));
  const actualDate = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Taipei", year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  dateChange(actualDate);
  await wait(() => q(".pickup-preview nav a:last-child")?.hash.includes("date=" + actualDate) && q("[data-published-days]"));
  check(!q("[data-ministry-countdown]:not([hidden])"), "Diagram time acquired a material countdown");
  q(".pickup-preview nav a:last-child").click();
  await wait(() => q("[data-local-pickup]"));
  check(!q(".pickup-time strong,[data-published-days]") && q("[data-local-pickup]").textContent.includes("19:45"),
    "Local variant lost priority to the diagram clock");
  await wait(() => navigator.serviceWorker.controller);
  await wait(() => caches.match("/data/snapshots/ministry-routes-hsinchu-county.json"));
  await fetch("/__ministry_offline", {method:"POST"});
  check((await fetch("/__uncached")).status === 503, "Origin remained available");
  const frame = document.createElement("iframe");
  frame.src = "/index.html?offline" + link.hash;
  document.body.append(frame);
  await wait(() => frame.contentDocument?.querySelector(".pickup-preview h1")?.textContent === "臺光路50號");
  check(frame.contentDocument.querySelector("[data-diagram-only]") && frame.contentDocument.querySelector(".pickup-time strong").textContent === "19:30",
    "Offline shared stop lost its published diagram");
  frame.remove();
  return {selected:selected.get("stop")};
}
try { await fetch("/__result", {method:"POST", body:JSON.stringify(await run())}); }
catch (error) { await fetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack || String(error)})}); }
