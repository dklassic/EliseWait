const check = (ok, message) => { if (!ok) throw Error(message); };
async function wait(find) {
  const end = performance.now() + 8000;
  do {
    const value = find();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 15));
  } while (performance.now() < end);
  throw Error("Timed out waiting for " + find);
}
function search(details, text) {
  const input = details.querySelector("input");
  input.value = text;
  input.dispatchEvent(new Event("input"));
}
async function run() {
  const details = await wait(() => document.querySelector("[data-route-directory]"));
  check(!details.open && !details.querySelector("input"), "Closed directory loaded results");
  details.open = true;
  const retry = await wait(() => [...details.querySelectorAll("button")].find(b => b.textContent === "Retry"));
  retry.click();
  const district = await wait(() => details.querySelector("select"));
  check(district.value === "竹北市", "Deep-linked district was lost");
  search(details, "j30220028");
  const external = details.querySelector("[data-directory-list] li > a");
  check(external?.textContent === "竹北026早上" && new URL(external.href).searchParams.get("dbid") === "6091450028",
    "Additional official timetable link missing");
  check(!details.querySelector("[data-local-route]"), "External route offered unverified local stops");
  search(details, "zzzz");
  check(details.querySelector("[data-directory-count]").textContent.includes("No matching"), "Empty result");
  search(details, "");
  district.value = "";
  district.dispatchEvent(new Event("change"));
  const more = details.querySelector("[data-directory-more]");
  check(!more.hidden && details.querySelectorAll("[data-directory-list] > li").length === 25, "Paging missing");
  more.click();
  check(details.querySelectorAll("[data-directory-list] > li").length === 50, "Second page missing");
  search(details, "J30220018");
  const local = details.querySelector("[data-local-route]");
  check(local, "Bundled source missing");
  local.open = true;
  const preview = await wait(() => local.querySelector("ol a"));
  const params = new URLSearchParams(preview.hash.split("?")[1]);
  check(params.get("stop") && params.get("date") === "2026-12-07", "Local visit deep link missing");
  preview.click();
  const panel = await wait(() => document.querySelector(".pickup-preview"));
  await wait(() => panel.querySelector("h1")?.textContent === params.get("addr"));
  location.hash = "trucks?area=lienchiang&district=北竿鄉&lang=en&date=2026-12-07";
  const beigan = await wait(() => document.querySelector("[data-route-directory]"));
  beigan.open = true;
  await wait(() => beigan.querySelector("input"));
  search(beigan, "Z21020001");
  const current = beigan.querySelector("[data-local-route]");
  current.open = true;
  await wait(() => current.querySelector("ol a"));
  check(current.textContent.includes("Scheduled departure"), "Departure shown as an arrival");
  const links = [...current.querySelectorAll("ol a")].map(a => a.hash);
  check(links.length === 10 && links.every(href => !href.includes("moenv-Z21020001-2-1f2782304fbe")
    && !href.includes("moenv-Z21020001-3-a55a2644eb5a")), "Superseded stop times returned to directory");
  return {ok:true};
}
try { await fetch("/__result", {method:"POST", body:JSON.stringify(await run())}); }
catch (error) { await fetch("/__result", {method:"POST", body:JSON.stringify({error:String(error)})}); }
