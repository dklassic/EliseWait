const $ = selector => document.querySelector(selector);
const phones = () => [...document.querySelectorAll("#answer .sorting-contact a[href^='tel:']")].map(a => a.getAttribute("href"));
const item = "ntpc-wig";
const helpline = (await (await fetch("/data/guide.json")).json()).sorting_help.phone.replaceAll("-", "");
const open = (area, district, lang, date = "2026-12-05") => {
  location.hash = "#guide?" + new URLSearchParams({area, district, lang, date, item});
};
async function until(check, label) {
  const deadline = Date.now() + 8000;
  while (!check()) {
    if (Date.now() >= deadline) throw Error(label + " on " + location.hash);
    await new Promise(done => setTimeout(done, 25));
  }
}

try {
  open("changhua", "", "en");
  const picker = "#answer .sorting-contact a[href*='location=choose']";
  await until(() => $(picker)?.textContent.includes("Choose a district") && phones().includes("tel:" + helpline),
    "Countywide lookup offers a district selector and helpline");
  if (phones().length !== 1) throw Error("A township's phone appeared countywide");
  $(picker).click();
  await until(() => $("#location-district")?.querySelector("option[value='鹿港鎮']"), "Changhua township chooser");
  $("#location-district").value = "鹿港鎮";
  $("#location-district").form.requestSubmit();
  await until(() => phones().includes("tel:+88647773274") && location.hash.includes(item), "Lukang contact for selected item");
  if (phones().length !== 1 || !$("#answer .sorting-contact").textContent.includes("Lukang") ||
      !$("#answer .sorting-contact a[href*='WR_S_04']") || !$("#answer .sorting-contact [data-source-date='app_checked']") ||
      $("#answer .verdict-basis") || $("#answer .item-pickup")) throw Error("Unresolved card contact or source incorrect");

  open("pingtung", "屏東市", "zh-Hant-TW");
  await until(() => $("#answer .sorting-contact")?.textContent.includes("屏東市清潔隊") &&
    phones().includes("tel:+88687361317") && phones().includes("tel:+88687361318"), "Pingtung City cleaning team lines");
  if (phones().length !== 2) throw Error("Unrelated phone in Pingtung City");
  open("changhua", "溪州鄉", "zh-Hant-TW");
  await until(() => phones().length === 1 && phones()[0] === "tel:" + helpline &&
    !$(picker) && $("#answer .sorting-contact")?.textContent.includes("資源回收諮詢專線"), "Unconfirmed local number falls back");
  open("keelung", "", "en");
  await until(() => !$(picker) && phones().length === 1 &&
    $("#answer .sorting-contact")?.textContent.includes("Recycling helpline"), "No furniture booking line used as a sorting contact");
  open("changhua", "鹿港鎮", "en", "2020-01-01");
  await until(() => $("#answer")?.textContent.includes("Local item rule unavailable") && !$("#answer .sorting-contact"),
    "Earlier date has no current sorting handoff or contact");
  await fetch("/__result", {method: "POST", body: "{}"});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error.stack || error)})});
}
