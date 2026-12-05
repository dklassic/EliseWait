const bulb = "municipal-249d0d8356c8dde2dbdf";
const tungsten = "municipal-d168364f7b10ec05a1a6";
const led = "municipal-c35946c77cc7cba7e208";
const $ = selector => document.querySelector(selector);
const typeLink = id => [...document.querySelectorAll("#answer .item-variants a")]
  .find(a => new URLSearchParams(a.hash.split("?")[1]).get("item") === id);

async function until(check, message) {
  const end = performance.now() + 8000;
  while (!check()) {
    if (performance.now() > end) throw Error(message + " on " + location.hash);
    await new Promise(done => setTimeout(done, 25));
  }
}

try {
  location.hash = "#guide?" + new URLSearchParams({area: "changhua", district: "鹿港鎮", village: "中興里",
    lang: "zh-Hant-TW", query: "燈泡", item: bulb, date: "2026-12-05"});
  await until(() => $("#answer .item-variants strong")?.textContent === "選擇材質或種類" && typeLink(tungsten),
    "Chinese light bulb choices in Lukang");
  const target = new URLSearchParams(typeLink(tungsten).hash.split("?")[1]);
  for (const [key, value] of Object.entries({area: "changhua", district: "鹿港鎮", village: "中興里",
    lang: "zh-Hant-TW", date: "2026-12-05", item: tungsten})) {
    if (target.get(key) !== value) throw Error("Type link lost " + key);
  }
  typeLink(tungsten).click();
  await until(() => $("#answer h2")?.textContent === "鎢絲燈泡" &&
    $("#answer .disposal-instruction")?.textContent.includes("垃圾車"), "Lukang tungsten bulb handoff");
  if ($("#answer .item-variants")) throw Error("Specific bulb links back to broad item");

  location.hash = "#guide?area=taipei&lang=en&item=" + bulb + "&date=2026-12-05";
  await until(() => $("#answer .item-variants strong")?.textContent === "Choose the material or type" &&
    typeLink(led), "English light bulb choices in Taipei");
  if (typeLink(tungsten)) throw Error("Offered Changhua's tungsten guidance in Taipei");
  typeLink(led).click();
  await until(() => $("#answer h2")?.textContent === "LED bulb" &&
    $("#answer a[href*='dep-recycle.gov.taipei']"), "LED bulb opens Taipei evidence");

  for (const [id, name] of [["municipal-95f9e8e79208082d83e6", "Cup"], ["municipal-41bb76350c7ec2d811b5", "Bowl"],
      ["municipal-589383ffc2dbb38c8e20", "Plate"], ["municipal-77850ae87af9f6aa3e05", "Saucer"],
      ["municipal-539be8a7f7198feb6fa1", "Meal box"]]) {
    location.hash = "#guide?area=hsinchu-city&lang=en&date=2026-12-05&query=" + encodeURIComponent(name) + "&item=" + id;
    await until(() => $("#answer h2")?.textContent === name && $("#answer .item-variants a") &&
      document.querySelector(`#matches [data-item="${id}"]`)?.textContent.includes("Choose the material or type"),
      "Search result and card for " + name);
    if (name === "Cup" && typeLink("plastic-drink-cup")?.textContent !== "Plastic takeaway drink cup")
      throw Error("Takeaway packaging cup must be distinguished from a household drinking cup");
    if (!$("#answer details summary")?.textContent.includes("Another material"))
      throw Error("Missing guidance for an unlisted material");
  }
  location.hash = "#guide?area=taipei&lang=en&date=2020-01-01&item=" + bulb;
  await until(() => $("#answer h2")?.textContent === "Light bulb" && !$("#answer .item-variants") &&
    $("#answer").textContent.includes("Local item rule unavailable"), "No type handoff before effective dates");
  await fetch("/__result", {method: "POST", body: "{}"});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error.stack || error)})});
}
