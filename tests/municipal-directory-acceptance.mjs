const $ = (selector) => document.querySelector(selector);
async function wait(fn, message) {
  const deadline = Date.now() + 9000;
  while (!fn()) {
    if (Date.now() > deadline) throw Error(message + " " + location.hash + " " + $("#answer")?.textContent?.slice(0,350));
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}
async function openItem(area, term, district = "") {
  const hash = "#guide?" + new URLSearchParams({area, lang:"zh-Hant-TW", date:"2026-12-04", query:term, district});
  if (location.hash !== hash) {
    const navigation = new Promise(resolve => window.addEventListener("hashchange", resolve, {once: true}));
    location.hash = hash;
    await navigation;
  }
  await wait(() => $("#query")?.value === term && $("#matches button[data-item] strong")?.textContent.includes(term), "search " + term);
  $("#matches button[data-item]").click();
}
try {
  await openItem("changhua", "行李箱", "埤頭鄉");
  await wait(() => $("#answer .disposal-instruction")?.textContent.includes("回收車"), "Pitou suitcase recycling");
  if (!$("#answer [href*='chepb.gov.tw']") || $("#answer [data-photo-area='changhua'] img")) throw Error("Expect illustrated Changhua source link");
  await openItem("changhua", "行李箱", "彰化市");
  await wait(() => $("#answer .disposal-instruction")?.textContent.includes("垃圾車"), "Changhua City suitcase garbage");
  await openItem("taichung", "冷凝墊");
  await wait(() => $("#answer .disposal-instruction")?.textContent.includes("垃圾車") &&
    $("#answer .reference-photos img")?.src.includes("recycle.epb.taichung.gov.tw"), "Taichung: garbage handoff and reference");
  await openItem("taoyuan", "人體模型");
  await wait(() => $("#answer .disposal-instruction")?.textContent.includes("垃圾車") &&
    $("#answer .reference-photos img")?.src.includes("recycle.tyoem.gov.tw"), "Taoyuan mannequin and reference");
  await openItem("taipei", "LED檯燈");
  await wait(() => $("#answer .reference-photos a")?.href.includes("dep-recycle.gov.taipei") &&
    $("#answer .disposal-instruction")?.textContent.includes("回收車") && !$("#answer [data-photo-area='taipei'] img") &&
    $("#answer [data-photo-area='new-taipei'] img"), "Taipei lamp and illustrated source");
  await fetch("/__result", {method:"POST", body:JSON.stringify({checked:true})});
} catch (error) {
  await fetch("/__result", {method:"POST", body:JSON.stringify({error:String(error.stack || error)})});
}
