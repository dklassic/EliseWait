const answer = () => document.querySelector("#answer");
const matches = () => document.querySelector("#matches");
const require = (value, message) => { if (!value) throw Error(message); };

async function wait(check, label) {
  const deadline = Date.now() + 10000;
  while (!check()) {
    if (Date.now() > deadline) throw Error("Timed out waiting for " + label);
    await new Promise(done => setTimeout(done, 20));
  }
}

function pickupStreams(container) {
  return [...container.querySelectorAll('a[href^="#trucks?"]')].map(a =>
    new URLSearchParams(a.hash.split("?")[1]).get("stream"));
}

async function selectQuery(query) {
  const input = document.querySelector("#query");
  input.value = query;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  const first = matches().querySelector("[data-item]");
  require(first, "No match for " + query);
  first.click();
  await wait(() => !!answer().querySelector(".badge"), "selected " + query);
  require(answer().querySelector("h2").textContent.includes(query), "Wrong result for " + query);
}

function checkRecyclingHandoff(label) {
  const streams = pickupStreams(answer());
  require(streams.length && streams.every(s => s === "recycling"), label + " should show recycling stops");
}

async function checkConditionHandoffs(area, item, branches) {
  for (const [condition, badge, stream] of branches) {
    location.hash = "#guide?" + new URLSearchParams({area, item, lang: "zh-Hant-TW", date: "2026-12-05"});
    await wait(() => branches.every(([key]) => answer().querySelector(`[data-condition="${key}"]`)),
      area + " condition choices");
    require(!answer().querySelector(".badge") && !pickupStreams(answer()).length,
      area + " must wait for the condition before giving a verdict or pickup route");
    answer().querySelector(`[data-condition="${condition}"]`).click();
    await wait(() => answer().querySelector(".badge")?.textContent === badge, area + " " + condition);
    const streams = pickupStreams(answer());
    require(stream ? streams.length && streams.every(s => s === stream) : !streams.length,
      area + " offered the wrong truck for " + condition);
  }
}

try {
  await wait(() => answer()?.querySelector(".disposal-instruction"), "ceramic disposal instructions");
  require(answer().textContent.includes("回收車"), "Ceramic instructions did not identify the recycling crew");
  checkRecyclingHandoff("Ceramic shards");
  await selectQuery("LED檯燈");
  require(answer().querySelector(".badge").textContent.includes("不可回收 · 不可燃垃圾"), "LED lamp lost its official category");
  require(!answer().querySelector(".badge [data-waste-type=recycling]"), "Non-recyclable label was highlighted as recyclable");
  checkRecyclingHandoff("LED desk lamp");
  await selectQuery("吊扇");
  const haulers = "https://wcds.moenv.gov.tw/WCDS/default.aspx";
  const targetLinks = target => [...answer().querySelectorAll("a")].filter(a => a.href === target);
  require(targetLinks(haulers).length === 1 && targetLinks(haulers)[0].classList.contains("button"),
    "Ceiling fan needs a single action for the licensed waste operator directory");
  require(!answer().querySelector('[href^="tel:"]') && !answer().querySelector(".item-pickup").textContent.includes("清潔隊確認"),
    "A known specialist handoff was labeled as an unknown classification");
  await selectQuery("PVC塑膠水管");
  const teams = "https://crd-rubbish.epd.ntpc.gov.tw/dispPageBox/Ntpcepd/NtpCp.aspx?ddsPageID=CONTACT";
  require(targetLinks(teams).length === 1 && targetLinks(haulers).length === 1,
    "PVC pipe needs the district contact and the separate construction-waste directory");
  await selectQuery("手持電扇");
  const components = [...answer().querySelectorAll(".handoff-steps li")];
  const battery = components.find(li => li.querySelector("strong").textContent.includes("電池"));
  require(battery && pickupStreams(battery).includes("recycling"), "The removed battery needs the recycling crew");
  const body = components.find(li => pickupStreams(li).includes("general"));
  require(body && body !== battery, "The fan body needs a separate garbage truck route");
  require(pickupStreams(answer()).length === components.flatMap(pickupStreams).length, "A whole-fan route was displayed");
  require(answer().textContent.includes("回收標誌"), "The crew-approved material exception was lost");
  body.querySelector('a[href^="#trucks?"]').click();
  await wait(() => document.querySelector('input[name="pickup-stream"][value="general"]:checked'),
    "fan body garbage truck filter");
  await checkConditionHandoffs("keelung", "municipal-40a144faf5ea6aa88212", [
    ["cleaned", "資源回收", "recycling"], ["still-soiled", "洽清潔隊確認分類", null],
  ]);
  await checkConditionHandoffs("taichung", "municipal-f657acfdcc1aa02bd790", [
    ["clean", "資源回收", "recycling"], ["dirty", "一般垃圾", "general"],
  ]);
  for (const [lang, name, wrapping, status] of [
    ["zh-Hant-TW", "瓷製花盆", "用報紙包好", "不可回收"],
    ["en", "Porcelain flowerpot", "flowerpot in newspaper", "Non-recyclable"],
  ]) {
    location.hash = "#guide?" + new URLSearchParams({area: "tainan", item: "municipal-3179759b8baf05139517", lang, date: "2026-12-05"});
    await wait(() => answer().querySelector("h2")?.textContent === name, name);
    require(answer().querySelector(".disposal-instruction").textContent.includes(wrapping), name + " needs local wrapping instructions first");
    require(answer().querySelector(".badge").textContent.includes(status), name + " has the wrong material classification");
    checkRecyclingHandoff(name);
  }
  location.hash = "#guide?area=yilan&lang=en&date=2026-12-05&item=ntpc-whiteboard";
  await wait(() => answer().querySelector(".disposal-instruction")?.textContent.includes("whiteboards"), "Yilan's whiteboard exclusion");
  require(answer().querySelector(".verdict-basis").textContent.includes("municipal item guidance"), "Missing local attribution");
  require(answer().querySelector(".item-sources a").href.includes("opendata.ilepb.gov.tw"), "Wrong source for Yilan's evidence");
  require(!pickupStreams(answer()).length, "An exclusion alone offered a truck for the whiteboard");
  await checkConditionHandoffs("taichung", "municipal-c82e0c15fe0eec4d62fe", [
    ["household-paint", "一般垃圾", "general"], ["other-paint", "洽清潔隊確認分類", null],
  ]);
  for (const [area, item, text, source] of [
    ["taichung", "municipal-ff904fd2945391004b57", "district cleaning team", "recycle.epb.taichung.gov.tw"],
    ["taoyuan", "municipal-ff904fd2945391004b57", "regular recycling truck does not accept", "recycle.tyoem.gov.tw"],
    ["kinmen", "municipal-346050ab90e04ca14de6", "licensed hazardous-waste contractor", "www.reca.gov.tw"],
  ]) {
    location.hash = "#guide?" + new URLSearchParams({area, item, lang: "en", date: "2026-12-05"});
    await wait(() => answer().querySelector(".disposal-instruction")?.textContent.includes(text), area + " chemical handoff");
    require([...answer().querySelectorAll("a")].some(a => a.hostname === source), area + " lost its source");
    require(!pickupStreams(answer()).length, area + " offered street collection for a special handoff");
  }
  await fetch("/__result", {method: "POST", body: JSON.stringify({ok:true})});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error:String(error.stack || error)})});
}
