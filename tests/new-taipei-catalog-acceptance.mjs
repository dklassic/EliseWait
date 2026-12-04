import init, {resolve_rules} from "/pkg/trash_web.js";
import {municipalRules} from "/guide-rules.js";

const $ = selector => document.querySelector(selector);
const assert = (value, message) => { if (!value) throw Error(message); };
async function until(test, message) {
  const stop = Date.now() + 12000;
  while (!test()) {
    if (Date.now() > stop) throw Error(message + " " + location.hash + " " + ($("#matches")?.textContent || "").slice(0,100));
    await new Promise(done => setTimeout(done, 30));
  }
}
function search(value) {
  $("#query").value = value;
  $("#query").dispatchEvent(new Event("input", {bubbles:true}));
}
try {
  const catalog = await (await fetch("/data/new-taipei-items.json")).json();
  const baseline = await (await fetch("/data/search.json")).json();
  const guide = await (await fetch("/data/guide.json")).json();
  const merged = new Map([...baseline.items, ...guide.source_groups].map(item => [item.id,item]));
  const fold = value => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const terms = new Map([...merged].map(([id,item]) =>
    [id,new Set([item.names["zh-Hant-TW"], ...item.aliases["zh-Hant-TW"]].map(fold))]));
  const city = guide.areas.find(area => area.id === "new-taipei");
  const {file} = municipalRules(guide, city, catalog.evidence);
  const byItem = Map.groupBy(file.rule, rule => rule.item);
  const reached = new Set();
  await init();
  for (const rule of catalog.evidence) {
    assert(merged.has(rule.item), "Unknown catalog item " + rule.item);
    if (!terms.get(rule.item).has(fold(rule.source_name))) continue;
    const selected = JSON.parse(resolve_rules(JSON.stringify({...file,rule:byItem.get(rule.item)}),
      city.id, rule.item, rule.effective_from, undefined, undefined, rule.condition));
    if (selected.some(r => (r.catalog_evidence || (r.catalog && r))?.source_name === rule.source_name)) reached.add(rule.source_name);
  }
  for (const name of catalog.coverage.published) assert(reached.has(name), "Unreachable source row " + name);
  await until(() => $("#matches [data-item]")?.dataset.item === "ntpc-desk-lamp", "Exact ordinary desk lamp");
  for (const label of ["台燈","desk lamp","LED檯燈"]) {
    search(label);
    const expected = label === "LED檯燈" ? "ntpc-led-desk-lamp" : "ntpc-desk-lamp";
    assert($("#matches [data-item]")?.dataset.item === expected, "Wrong first result " + label);
  }
  search("紙尿布");
  const diaper = $("#matches [data-item]");
  assert(diaper.dataset.item === "diaper" && !!diaper.dataset.itemCondition, "A published variant should use the shared item");
  diaper.click();
  await until(() => $("#answer .disposal-instruction") && location.hash.includes("condition="), "Direct source variant");
  for (const id of ["ntpc-led-desk-lamp","ntpc-desk-lamp"]) {
    location.hash = "#guide?area=new-taipei&lang=en&item=" + id;
    await until(() => $("#answer img")?.getAttribute("src")?.includes("/media/") &&
      $("#answer h2")?.textContent.toLowerCase().includes(id.includes("-led-") ? "led" : "desk") &&
      (id.includes("-led-") || !$("#answer h2").textContent.toLowerCase().includes("led")), "Lamp reference");
    await $("#answer img").decode();
    assert($("#answer img").naturalWidth > 0 && $("#answer a[href*='/Upload/']"), "Source link and decoded thumbnail");
  }
  const multi = catalog.evidence.find(rule => rule.photos?.length === 3);
  assert(multi, "Multi-photo item missing");
  location.hash = "#guide?area=new-taipei&item=" + multi.item + (multi.condition ? "&condition=" + multi.condition : "");
  await until(() => $("#answer").querySelectorAll("a[href*='/Upload/']").length === 3, "All three original photo links");
  location.hash = "#guide?area=keelung&lang=en&item=" + multi.item;
  const originals = multi.photos.map(photo => photo.url);
  await until(() => {
    const links = [...document.querySelectorAll("#answer [data-photo-area='new-taipei'] a")].map(a => a.href);
    return JSON.stringify(links.filter(url => originals.includes(url))) === JSON.stringify(originals) &&
      $("#answer .item-photo-examples [data-photo-area='new-taipei']");
  }, "Keelung offers every stone furniture example once in publisher order");
  location.hash = "#guide?area=taipei&lang=en&item=ntpc-led-desk-lamp";
  await until(() => $("#answer .badge") && $("#answer a[href*='dep-recycle.gov.taipei']"), "Taipei's own LED desk-lamp rule");
  location.hash = "#guide?area=taipei&lang=en&query=LED檯燈";
  await until(() => $("#query").value === "LED檯燈" && !$("#answer h2"), "Taipei lookup");
  assert($("#matches [data-item='ntpc-led-desk-lamp']"), "Taipei LED lamp source match");
  location.hash = "#guide?area=keelung&lang=en&item=ntpc-led-desk-lamp";
  await until(() => $("#answer h2")?.textContent === "LED desk lamp" && $("#answer .badge"), "Shared lamp in Keelung");
  await until(() => $("#answer [data-photo-area='new-taipei'] img") &&
    $("#answer [data-photo-area='taipei'] a"), "Keelung lamp shows both municipal examples");
  await $("#answer [data-photo-area='new-taipei'] img").decode();
  assert([...document.querySelectorAll("#answer a[href*='recycle.ntpc.gov.tw']")].every(link => link.closest(".reference-photos")),
    "New Taipei disposal rule leaked into Keelung");
  location.hash = "#guide?area=keelung&lang=en&query=LED檯燈";
  await until(() => $("#matches [data-item='ntpc-led-desk-lamp']") && !$("#answer h2"), "Shared lamp search in Keelung");
  location.hash = "#guide?area=keelung&lang=en&item=ntpc-trousers";
  await until(() => new URLSearchParams(location.hash.split("?")[1]).get("item") === "trousers"
    && $("#answer h2")?.textContent === merged.get("trousers").names.en, "An old New Taipei bookmark opens the shared item");
  await navigator.serviceWorker.ready;
  await until(() => navigator.serviceWorker.controller, "Service worker control");
  assert(await caches.match("/data/new-taipei-items.json"), "Text guide missing from installation cache");
  const thumb = catalog.evidence.find(rule => rule.item === "ntpc-led-desk-lamp").photos[0].thumbnail;
  assert(!(await caches.match(thumb)), "Reference image was cached at installation");
  await fetch("/__offline", {method:"POST"});
  const frame = document.createElement("iframe");
  frame.src = "/#guide?area=new-taipei&lang=en&item=ntpc-led-desk-lamp";
  document.body.append(frame);
  await until(() => frame.contentDocument?.querySelector("#answer .badge"), "Offline item after fresh navigation");
  assert(frame.contentDocument.querySelector("#answer .disposal-instruction").textContent.toLowerCase().includes("wrap"),
    "Offline disposal instructions");
  await fetch("/__result", {method:"POST", body:JSON.stringify({coverage:catalog.coverage,offline:true})});
} catch (error) {
  await fetch("/__result", {method:"POST", body:JSON.stringify({error:String(error.stack || error)})});
}
