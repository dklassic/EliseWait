const q = selector => document.querySelector(selector);
const check = (result, message) => { if (!result) throw Error(message); };

async function wait(probe) {
  const end = performance.now() + 8000;
  while (performance.now() < end) {
    const value = probe();
    if (value) return value;
    await new Promise(done => setTimeout(done, 20));
  }
  throw Error("Timed out waiting for " + probe);
}

async function run() {
  const params = new URLSearchParams(location.hash.split("?")[1]), en = params.get("lang") === "en";
  const directory = await wait(() => q("[data-route-directory]"));
  directory.open = true;
  const input = await wait(() => q("[data-directory-query]"));
  check(directory.textContent.includes(en ? "official route diagram or timetable" : "官方路線圖或路線班表"), "Timetable source caption");
  input.value = "E82420001 街";
  input.dispatchEvent(new Event("input"));
  const row = await wait(() => q('[data-ministry-cards][data-id="6971473739"] ul li'));
  const list = row.closest("details");
  check(list.querySelector("[data-repeated-numbers]")?.textContent.includes(en ? "stop number 21" : "站號 21"), "Printed numbers missing");
  check(list.querySelectorAll("ul li").length === 2 && !list.querySelector("ol"), "Addresses were assigned a travel order");
  const stop = list.querySelector('[data-ministry-visit="7350419592"]');
  check(stop.textContent === "燕平街25號", "Wrong official card");
  const base = stop.hash;
  stop.click();
  await wait(() => q(".pickup-preview h1")?.textContent === "燕平街25號");
  check(q("[data-repeated-numbers]").textContent.includes(en ? "Travel order is unconfirmed" : "行車先後順序尚未確認"), "Missing route qualification");
  check(q("[data-ministry-source]").href.endsWith("dbid=7350419592") && q(".pickup-time strong").textContent === "16:35", "Changed source card or printed time");
  check(!q(".pickup-preview nav,[data-local-pickup],[data-truck-position]"), "Unconfirmed stop order or progress");

  async function alias(address) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(address)));
    const tag = [...bytes.slice(0,6)].map(b => b.toString(16).padStart(2,"0")).join("");
    return base.replace("7350419592", "row-21-" + tag);
  }
  const prev = q(".pickup-preview");
  location.hash = await alias("燕平街25號");
  await wait(() => q(".pickup-preview") !== prev && q("[data-ministry-source]")?.href.endsWith("dbid=7350419592"));
  location.hash = await alias("未知地點");
  await wait(() => q(".pickup-preview [role=status]")?.textContent.includes(en ? "missing" : "找不到"));
  // This separate test route has two official card IDs at one identical numbered address.
  const missing = q(".pickup-preview");
  location.hash = (await alias("共用地點")).replace("6971473739", "9990001");
  await wait(() => q(".pickup-preview") !== missing && q(".pickup-preview [role=status]")?.textContent.includes(en ? "missing" : "找不到"));
  check(!q("[data-ministry-source]"), "Ambiguous shared row selected a card");
  return {lang:params.get("lang")};
}

try {
  const result = await run();
  await fetch("/__result", {method:"POST", body:JSON.stringify(result)});
} catch (error) {
  await fetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack})});
}
