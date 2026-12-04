const $ = selector => document.querySelector(selector);
const steel = "municipal-850aa6f0a0838b843bca";
const citySource = "https://recycle.ntpc.gov.tw/Article/Index/category16";
async function until(test, message) {
  const deadline = Date.now() + 8000;
  while (!test()) {
    if (Date.now() >= deadline) throw Error(message + " — " + location.hash);
    await new Promise(done => setTimeout(done, 25));
  }
}
async function openResult(name, id) {
  location.hash = "#guide?area=new-taipei&lang=zh-Hant-TW&date=2026-12-05&query=" + encodeURIComponent(name);
  await until(() => $("#query")?.value === name && !$("#answer h2") &&
    $("#matches [data-item]")?.dataset.item === id, "First search result for " + name);
  $("#matches [data-item]").click();
  await until(() => $("#answer h2"), "Opened " + name);
}
try {
  for (const [name, id] of [["手推車(鐵製)", steel], ["鐵製手推車", steel], ["手推車", "ntpc-handcart"]]) {
    await openResult(name, id);
    await until(() => $("#answer .badge")?.textContent === "可回收 · 其他廢金屬", "New Taipei verdict for " + name);
    const text = $("#answer").textContent;
    if (!text.includes("循線回收車") || !text.includes("體積較大") || !text.includes("約定時間收運") ||
        !$('#answer a[href="' + citySource + '"]')) throw Error("Missing cart handoff or source for " + name);
    if (id === steel && !$("#answer .verdict-basis").textContent.includes("適用範圍"))
      throw Error("Missing municipal scope attribution");
  }
  await openResult("手推車輪胎", "ntpc-handcart-tire");
  await until(() => $("#answer .badge")?.textContent === "不可回收 · 一般垃圾", "New Taipei tire verdict");
  location.hash = "#guide?area=taoyuan&lang=zh-Hant-TW&date=2026-12-05&item=" + steel;
  await until(() => $("#answer .badge")?.textContent.includes("鐵製品") &&
    $("#answer").textContent.includes("輪胎分離") && $("#answer a[href*='recycle.tyoem.gov.tw']"),
    "Taoyuan dismantling instruction");
  location.hash = "#guide?area=taipei&lang=zh-Hant-TW&date=2026-12-05&item=" + steel;
  await until(() => $("#answer [data-official-status='可回收']") &&
    $("#answer .verdict-basis")?.textContent.includes("適用範圍") &&
    $("#answer").textContent.includes("若體積較大") && $("#answer a[href*='dep-recycle.gov.taipei']"),
    "Taipei metal-cart verdict and size qualification");
  await fetch("/__result", {method:"POST", body:"{}"});
} catch (error) {
  await fetch("/__result", {method:"POST", body:JSON.stringify({error:String(error.stack || error)})});
}
