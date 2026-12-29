import init, { resolve_rules } from "/pkg/trash_web.js";
import { municipalRules } from "/guide-rules.js";
import { districtsForArea } from "/location-boundaries.js";
import { readRoute } from "/common.js";

const assert = {
  ok(value, msg) { if (!value) throw Error(msg || "expected a result"); },
  equal(value, expected, msg) { if (value !== expected) throw Error(msg || JSON.stringify({ value, expected })); },
  deepEqual(value, expected) { this.equal(JSON.stringify(value), JSON.stringify(expected)); },
};

let guide, items;
const municipalities = new Map();
const municipality = id => municipalities.get(id);
const glassCup = "municipal-51e25edb9bb7259f1b2b";

async function loadMunicipality(area) {
  const catalog = await (await fetch("/" + area.item_catalog)).json();
  assert.equal(catalog.area, area.id);
  assert.ok(catalog.evidence.length, area.id + " has no published item evidence");
  const { file, choices } = municipalRules(guide, area, catalog.evidence);
  const publication = [file.reviewed, catalog.reviewed].sort().at(-1);
  const rows = Map.groupBy(file.rule, row => row.item);
  const citySources = new Set(catalog.evidence.map(row => row.source_url));
  municipalities.set(area.id, { choices, citySources, resolve(item, district, condition, date = publication) {
    const subset = { ...file, rule: rows.get(item) || [] };
    return JSON.parse(resolve_rules(JSON.stringify(subset), area.id, item, date, district, undefined, condition));
  } });
}

function auditCatalog() {
  assert.equal(guide.areas.length, 22);
  const coverage = {};
  for (const area of guide.areas) {
    const evidence = { named: 0, inferred: 0, national: 0, confirmation: 0, conditional: 0 };
    coverage[area.id] = evidence;
    const { resolve, choices, citySources } = municipality(area.id);
    for (const item of [...items, ...guide.source_groups]) {
      const label = area.id + "/" + item.id;
      const matches = resolve(item.id);
      assert.ok(matches.length, label);
      for (const row of matches) {
        assert.ok(guide.source_records[row.source_url] || citySources.has(row.source_url), label + " source");
        if (row.catalog) {
          const publisher = row.catalog_evidence || row;
          assert.ok(citySources.has(publisher.source_url), label + " used evidence from another catalog");
        }
        for (const source of [row.catalog_evidence, row.item_evidence].filter(Boolean)) {
          assert.ok(citySources.has(source.source_url) || guide.source_records[source.source_url], label + " evidence");
        }
        if (row.catalog_relation === "agreement" || row.catalog_relation === "evidence-only" && row.guide_choice) {
          assert.ok(row.catalog_evidence, label + " missing supporting record");
        }
        assert.ok(row.instructions.en && row.instructions["zh-Hant-TW"], label);
        if (row.guide_choice) {
          assert.equal(row.source_url, choices.get(row.guide_choice).source_url, label);
          assert.equal(row.instructions.en, choices.get(row.guide_choice).guidance.en);
          assert.equal(row.instructions["zh-Hant-TW"], choices.get(row.guide_choice).guidance["zh-Hant-TW"]);
        }
      }
      const local = matches.filter(row => !row.guide_choice?.startsWith("national-"));
      if (matches.every(row => row.guide_choice === "local-confirmation")) evidence.confirmation++;
      else if (matches.some(row => row.catalog_relation || row.listed)) evidence.named++;
      else if (local.length) evidence.inferred++;
      else evidence.national++;
      if (matches.some(row => row.condition || row.district || row.village)) evidence.conditional++;
      const districts = matches.some(row => row.district) ? Object.keys(districtsForArea(area.id)) : [undefined];
      for (const district of districts) {
        const localMatches = district ? resolve(item.id, district) : matches;
        assert.ok(localMatches.length, label + " empty district " + district);
        if (localMatches.some(row => row.village)) continue;
        const conditions = new Set(localMatches.map(row => row.condition).filter(Boolean));
        for (const condition of conditions) {
          const resolved = resolve(item.id, district, condition);
          assert.equal(resolved.length, 1, [label, district, condition, JSON.stringify(resolved)].join(" "));
        }
      }
      if (matches.length > 1)
        assert.ok(matches.some(row => row.district || row.village || row.condition), label + " ambiguous");
    }
  }
  return coverage;
}

function auditNewLocalInstructions() {
  const local = (area, item, district, condition) => municipality(area).resolve(item, district, condition, "2026-12-05");
  const one = (area, item, district, condition) => {
    const rules = local(area, item, district, condition);
    assert.equal(rules.length, 1, [area, item, district, condition, JSON.stringify(rules)].join(" "));
    return rules[0];
  };
  for (const area of ["chiayi-county", "hualien"]) {
    const id = "ntpc-insecticide-aerosol-can";
    const empty = one(area, id, undefined, "empty");
    assert.equal(empty.stream, "recycling");
    assert.equal(empty.action_kind, area === "hualien" ? "consult" : "pickup");
    const full = one(area, id, undefined, "contents-remaining");
    assert.equal(full.stream, "check");
    assert.equal(full.action_kind, "consult");
  }
  const toufen = "頭份市", other = "苗栗市";
  for (const [id, fate] of [["ethernet-cable", "general"], ["ntpc-mouse-pad", "general"], ["power-strip", "recycling"]]) {
    assert.equal(one("miaoli", id, toufen).stream, fate);
    assert.ok(!local("miaoli", id, other).some(rule => rule.guide_choice?.startsWith("toufen-")));
  }
  const litter = one("miaoli", "ntpc-cat-litter", toufen, "small-quantity");
  assert.deepEqual([litter.stream, litter.pickup_stream, litter.action_kind], ["general", "recycling", "pickup"]);
  assert.equal(one("miaoli", "ntpc-cat-litter", toufen, "larger-quantity").action_kind, "consult");
  assert.equal(one("miaoli", "ntpc-paint-can", toufen, "empty").stream, "recycling");
  assert.equal(one("miaoli", "ntpc-paint-can", toufen, "small-water-based").stream, "general");
  assert.equal(one("miaoli", "ntpc-paint-can", toufen, "other-paint").action_kind, "consult");
  assert.equal(one("penghu", "cooking-oil", "馬公市").guide_choice, "magong-cooking-oil");
  assert.equal(one("penghu", "cooking-oil", "七美鄉").guide_choice, "national-oil");
  assert.equal(one("penghu", "book").guide_choice, "plain-paper");
  assert.equal(one("penghu", "packing-foam").guide_choice, "foam");
  assert.equal(one("lienchiang", "ntpc-whiteboard").stream, "general");
  assert.equal(one("lienchiang", "ntpc-correction-fluid-bottle").stream, "general");
  assert.equal(one("miaoli", "municipal-d7684338b2c4bf53c838", toufen).action_kind, "dropoff");
  assert.equal(one("hualien", "municipal-d7684338b2c4bf53c838").guide_choice, "national-special-medicines");
}

function auditExceptions() {
  const taichung = municipality("taichung");
  for (const area of guide.areas) {
    const cupRules = municipality(area.id).resolve(glassCup);
    assert.ok(cupRules.length && cupRules.every(rule => rule.stream === "recycling"), area.id + " glass drinking cup");
  }
  assert.deepEqual(taichung.resolve(glassCup).map(rule => rule.guide_choice), ["glass-container"]);
  assert.deepEqual(taichung.resolve("ntpc-plastic-rope").map(rule => rule.stream), ["recycling"]);
  assert.deepEqual(taichung.resolve("ntpc-venetian-blinds", undefined, "plastic").map(rule => rule.stream), ["recycling"]);
  assert.deepEqual(taichung.resolve("ntpc-audio-cassette-tape-ribbon").map(rule => rule.stream), ["general"]);
  const miaoli = municipality("miaoli");
  for (const [district, choice, stream] of [["頭份市", "toufen-separate-glass", "recycling"], ["苗栗市", "national-glass-mirrors", "general"]]) {
    assert.deepEqual(miaoli.resolve("ntpc-mirror", district).map(rule => [rule.guide_choice, rule.stream]), [[choice, stream]]);
  }
  const heading = guide.source_groups.find(item => item.names["zh-Hant-TW"] === "金屬容器及金屬用品" && item.names.en === "Metal containers and utensils");
  assert.ok(heading, "bilingual metal containers and utensils heading");
  assert.deepEqual(taichung.resolve(heading.id).map(rule => [rule.guide_choice, rule.listed]), [["metal-articles", true]]);
  const tin = items.find(item => item.names["zh-Hant-TW"] === "八寶粥鐵罐");
  const [tinRule] = taichung.resolve(tin.id);
  assert.equal(tinRule.guide_choice, "metal-articles");
  assert.equal(tinRule.stream, "recycling");
  assert.ok(tin.tags.includes("metal-cans"));
  for (const id of ["ntpc-butane-cartridge-or-household-pressurized-canister", "ntpc-spray-paint-can"]) {
    const item = [...items, ...guide.source_groups].find(entry => entry.id === id);
    assert.ok(item.tags.includes("pressure-container") && !item.tags.includes("metal-cans"));
    assert.ok(taichung.resolve(id).every(rule => rule.guide_choice !== tinRule.guide_choice));
  }
  const bicycleRules = municipality("kaohsiung").resolve("bicycle");
  assert.ok(bicycleRules.every(rule => rule.stream === "recycling"), "A group source must preserve bicycle recycling");
  const yilan = municipality("yilan");
  const tapes = "municipal-ee4d0e40bb863e89fce7";
  assert.equal(guide.item_redirects["municipal-a6d390082700d045eabf"], tapes);
  for (const id of [tapes, ...guide.item_members[tapes]]) {
    assert.deepEqual(yilan.resolve(id).map(row => [row.stream, row.action_kind]), [["recycling", "pickup"]]);
  }
  const [extinguisher] = taichung.resolve("ntpc-fire-extinguisher", undefined, undefined, "2026-12-29");
  assert.equal(extinguisher.action_kind, "consult");
  assert.ok(extinguisher.instructions.en.includes("original seller") &&
    extinguisher.instructions.en.includes("fire equipment dealer"), "Taichung extinguisher return options");
  for (const id of ["ntpc-radio-cassette-recorder", "municipal-b647bfedb7a19daa19a6"]) {
    const [rule] = yilan.resolve(id);
    assert.equal(rule.guide_choice, "radio-cassette-recorders");
    assert.equal(rule.action_kind, "consult");
  }
  const keelung = municipality("keelung").resolve("guava")[0];
  assert.equal(keelung.stream, "general");
  assert.ok(keelung.guide_choice && !keelung.listed);
  const hualien = municipality("hualien").resolve("guava")[0];
  assert.equal(hualien.stream, "food");
  assert.equal(hualien.catalog_relation, "agreement");
  assert.ok(hualien.guide_choice && hualien.catalog_evidence.listed, "Hualien guava needs both its material rule and the named city record");
  const changhua = municipality("changhua");
  assert.deepEqual(changhua.resolve("suitcase", "員林市").map(r => r.stream), ["recycling"]);
  assert.deepEqual(changhua.resolve("suitcase", "彰化市").map(r => r.stream), ["general"]);
  const straw = municipality("chiayi-city");
  assert.deepEqual(straw.resolve("plastic-straw").map(r => r.stream).sort(), ["general", "recycling"]);
  assert.equal(straw.resolve("plastic-straw", undefined, "clean")[0].stream, "recycling");
  const taoyuan = municipality("taoyuan");
  assert.deepEqual(taoyuan.resolve("plastic-bag").map(r => r.condition).sort(), ["clean", "dirty"]);
  assert.equal(taoyuan.resolve("plastic-bag", undefined, "dirty")[0].stream, "general");
  const ntpc = municipality("new-taipei");
  const clean = ntpc.resolve("plastic-bag", undefined, "clean");
  assert.ok(clean.some(r => r.source_name === "乾淨塑膠袋、乾淨黑色塑膠袋" && r.stream === "recycling"));
  assert.ok(ntpc.resolve("plastic-bag", undefined, "dirty").every(r => r.source_name !== "乾淨塑膠袋、乾淨黑色塑膠袋"));
  const taipei = municipality("taipei");
  assert.equal(taipei.resolve("bamboo-shoot-husk")[0].guide_choice, undefined);
  assert.deepEqual(taipei.resolve("bamboo-shoot-husk", undefined, undefined, "2025-12-31"), []);
}

async function auditInterface() {
  const until = async (fn, label) => {
    const end = Date.now() + 5000;
    while (!fn()) {
      if (Date.now() > end) throw Error("Missing " + label + " on " + location.hash);
      await new Promise(done => setTimeout(done, 20));
    }
  };
  const answer = document.querySelector("#answer");
  await auditIndividualItems(until);
  await auditGlassGroup(until, answer);
  const walnut = items.find(item => item.names.en === "Walnut kernels");
  location.hash = "#guide?area=taoyuan&lang=en&date=2026-12-05&item=" + walnut.id;
  await until(() => answer.querySelector(".municipal-suggestion")?.textContent.includes("Suggested sorting · Food scraps"),
    "agreed sorting suggestion for walnut kernels");
  assert.equal(answer.querySelector(".badge").textContent, "Local sorting rule unconfirmed");
  const pineapple = items.find(item => item.names.en === "Pineapple end");
  location.hash = "#guide?area=taipei&lang=en&date=2026-12-05&item=" + pineapple.id;
  await until(() => answer.querySelector("h2")?.textContent === pineapple.names.en &&
    !answer.querySelector(".municipal-suggestion"), "suppressed suggestion for conflicting pineapple end rules");
  assert.equal(answer.querySelector(".badge").textContent, "Local sorting rule unconfirmed");
  const tin = items.find(item => item.names["zh-Hant-TW"] === "八寶粥鐵罐");
  location.hash = "#guide?area=taichung&lang=zh-Hant-TW&date=2026-12-04&item=" + tin.id;
  await until(() => answer.querySelector('[data-tags="matched"]')?.textContent.includes("金屬包裝罐")
    && answer.querySelector(".disposal-instruction")?.textContent.includes("將金屬罐"), "Taichung porridge tin instructions");
  location.hash = "#guide?area=kaohsiung&district=鼓山區&lang=en&item=suitcase&date=2026-12-03";
  await until(() => answer.querySelector(".municipal-comparison summary")?.textContent.includes("How other municipalities"), "comparison for nationwide guidance");
  const comparison = answer.querySelector(".municipal-comparison");
  comparison.querySelector("summary").click();
  await until(() => comparison.querySelector("li strong"), "loaded comparison entries");
  const entries = [...comparison.querySelectorAll("li")];
  const entry = entries.find(li => li.querySelector("strong").textContent === "Changhua County");
  assert.ok(entry.textContent.includes("Recycling") && entry.textContent.includes("General waste"));
  assert.ok(!entries.some(li => ["Kaohsiung City", "Nantou County"].includes(li.querySelector("strong").textContent)));
  const link = entry.querySelector("a");
  const params = new URLSearchParams(link.hash.split("?")[1]);
  assert.equal(params.get("district"), "");
  assert.equal(params.get("date"), "2026-12-03");
  link.click();
  await until(() => answer.querySelector("#subdivision-form"), "district picker");
  assert.ok(answer.querySelector(".municipal-comparison"), "comparison alongside district choices");
  const form = answer.querySelector("form");
  const select = form.elements.location;
  assert.equal([...select.options].find(o => o.value === "員林市").text, "Yuanlin City");
  select.value = "員林市";
  form.requestSubmit();
  await until(() => answer.querySelector(".badge")?.textContent === "Recycling", "Yuanlin verdict");
  assert.ok(!answer.querySelector(".municipal-suggestion"), "Yuanlin already has a local rule");
  const localComparison = answer.querySelector(".municipal-comparison");
  localComparison.querySelector("summary").click();
  await until(() => localComparison.querySelector("li strong"), "comparison alongside Yuanlin's local verdict");
  const otherAreas = [...localComparison.querySelectorAll("li strong")].map(label => label.textContent);
  assert.ok(otherAreas.includes("Taipei City"));
  assert.ok(!otherAreas.includes("Changhua County"));
  location.hash = "#guide?area=changhua&lang=en&item=suitcase&district=Changhua+City&date=2026-12-03";
  await until(() => answer.querySelector(".badge")?.textContent === "General waste", "Changhua verdict");
  location.hash = "#guide?area=keelung&district=仁愛區&lang=zh-Hant-TW&item=guava&date=2026-12-03";
  await until(() => answer.querySelector(".verdict-basis a"), "local inference");
  assert.ok(answer.querySelector(".verdict-basis").textContent.includes("芭樂"));
  answer.querySelector(".municipal-comparison summary").click();
  await until(() => answer.querySelector(".municipal-comparison").textContent.includes("花蓮縣"), "Chinese comparison");
  answer.querySelector(".verdict-basis a").click();
  await until(() => document.querySelector("#sort-question")?.textContent.includes("生"), "linked guide step");
  await auditTagBrowsing(until);
}

async function auditIndividualItems(until) {
  const group = "municipal-2fab102f32f7d9995e39";
  const label = "小家電、行動電話、呼叫 器、電熱水瓶、電磁爐、脫水機、電鍋、飲水機、微波爐";
  location.hash = "#guide?" + new URLSearchParams({area: "taipei", lang: "zh-Hant-TW", category: "all"});
  const browse = () => [...document.querySelectorAll("#browse [data-item]")].map(el => el.dataset.item);
  await until(() => browse().includes("ntpc-pager"), "individual items in category browsing");
  const listed = browse();
  assert.ok(listed.every(id => !guide.item_members[id]), "source group in browse results");
  assert.equal(listed.length, items.length);
  for (const item of items) {
    const headword = item.names["zh-Hant-TW"].replace(/[（(][^（）()]*[）)]/gu, "");
    assert.ok(!headword.includes("、"), "enumerated item label: " + headword);
  }
  const results = () => [...document.querySelectorAll("#matches [data-item]")].map(el => el.dataset.item);
  for (const [query, expected] of [[label, guide.item_members[group]], ["呼叫 器", ["ntpc-pager"]],
    ["行動電話", ["mobile-phone"]], ["烘乾機", ["ntpc-clothes-dryer"]]]) {
    location.hash = "#guide?" + new URLSearchParams({area: "taipei", lang: "zh-Hant-TW", query});
    await until(() => document.querySelector("#query").value === query && results().length, "search " + query);
    assert.deepEqual(results().slice(0, expected.length), expected);
    assert.ok(results().every(id => !guide.item_members[id]), "source group in search results");
  }
  for (const [lang, query] of [["zh-Hant-TW", "錄音帶與錄影帶"], ["en", "Audio and video cassettes"]]) {
    location.hash = "#guide?" + new URLSearchParams({area: "yilan", lang, query, date: "2026-12-29"});
    await until(() => document.querySelector("#query").value === query && results().length, "search " + query);
    assert.deepEqual(results().slice(0, 2).sort(), [...guide.item_members["municipal-ee4d0e40bb863e89fce7"]].sort());
  }
}

async function auditGlassGroup(until, answer) {
  const context = { area: "taichung", district: "西區", lang: "zh-Hant-TW", date: "2026-12-05" };
  const oldGroup = "municipal-5caec25df646b29534fb";
  location.hash = "#guide?" + new URLSearchParams({ ...context, item: oldGroup });
  await until(() => readRoute().params.get("item") === "glass-tableware" && answer.querySelector(".group-members a"), "redirected glass tableware group");
  const members = [...answer.querySelectorAll(".group-members a")];
  for (const name of ["玻璃杯", "玻璃碗", "玻璃盤"]) assert.ok(members.some(link => link.textContent === name), "missing member " + name);
  members.find(link => link.textContent === "玻璃杯").click();
  await until(() => readRoute().params.get("item") === glassCup && answer.querySelector("h2")?.textContent === "玻璃杯"
    && answer.querySelector(".badge")?.textContent === "資源回收"
    && answer.querySelector('[data-tags="matched"] a[data-tag="glass-tableware"]')
    && answer.querySelector('.verdict-basis a[data-sort-step="glass-container"]')
    && answer.querySelector(".disposal-instruction")?.textContent.includes("家戶玻璃瓶、碗、杯可回收"), "Taichung glass cup recycling card");
  for (const [key, value] of Object.entries(context)) assert.equal(readRoute().params.get(key), value, "glass cup lost " + key);

  const query = document.querySelector("#query");
  query.value = "飲水玻璃杯";
  query.dispatchEvent(new Event("input", { bubbles: true }));
  await until(() => readRoute().params.get("query") === "飲水玻璃杯" && document.querySelector("#matches [data-item]")?.dataset.item === glassCup, "specific glass cup alias as first search result");
}

async function auditTagBrowsing(until) {
  const get = selector => document.querySelector(selector);
  const param = key => new URLSearchParams(location.hash.split("?")[1]).get(key);
  const guava = items.find(item => item.id === "guava");
  const keelung = municipality("keelung");
  const rule = keelung.resolve("guava")[0];
  const choice = keelung.choices.get(rule.guide_choice);
  const tag = choice.match_tags.find(key => guava.tags.includes(key));
  const label = guide.tags[tag];
  const link = group => `[data-tags="${group}"] a[data-tag="${tag}"]`;

  const guideTag = get("#sort-steps " + link("selector"));
  assert.equal(guideTag.textContent, label["zh-Hant-TW"]);
  guideTag.click();
  await until(() => get("#browse-tag")?.value === tag, "Chinese guide tag filter");
  get('#browse [data-category="general"]').click();
  await until(() => get('#browse [data-category="general"][aria-pressed="true"]'), "combined category and tag");
  assert.ok(get('#browse [data-item="guava"]'));
  assert.ok(!get('#browse [data-item="mattress"]'));
  get('#browse [data-item="guava"]').click();
  await until(() => get("#answer " + link("matched")), "Chinese tag-based verdict");
  assert.equal(get("#answer " + link("matched")).textContent, label["zh-Hant-TW"]);
  assert.equal(get("#answer .badge").textContent, "一般垃圾");
  assert.equal(param("category"), "general");
  assert.equal(param("tag"), tag);
  get("#language").click();
  await until(() => get("#answer " + link("item"))?.textContent === label.en, "English item tags");
  get("#answer " + link("matched")).click();
  await until(() => !get("#answer h2") && get("#browse-tag")?.selectedOptions[0].text === label.en, "English tag link");
  const shared = new URL(location.href);
  assert.equal(param("date"), "2026-12-03");
  assert.equal(param("area"), "keelung");
  assert.equal(param("district"), "仁愛區");
  assert.equal(param("item"), null);
  assert.equal(param("step"), null);

  get("#area").click();
  await until(() => get("#location-area"), "city picker");
  get("#location-area").value = "hualien";
  get("#location-area").dispatchEvent(new Event("change", { bubbles: true }));
  get("#location-confirm").click();
  await until(() => get('#browse [data-category="general"][aria-pressed="true"]') && param("area") === "hualien" &&
    !get('#browse [data-item="guava"]'), "local category excludes guava in Hualien");
  get('#browse [data-category="food"]').click();
  await until(() => get('#browse [data-item="guava"]'), "Hualien food category and tag");
  get('#browse [data-item="guava"]').click();
  await until(() => get("#answer .badge")?.textContent === "Food scraps", "Hualien listed verdict");
  assert.ok(get('#answer [data-tags="guide"] a'));
  assert.ok(get('#answer [data-tags="matched"]'), "Hualien's listed guava confirms the tag-driven produce rule");
  location.hash = shared.hash;
  // In the split layout both municipalities can already show this fruit and tag.
  await until(() => get('#browse [data-category="general"][aria-pressed="true"]') &&
    get('#browse [data-item="guava"]') && get("#browse-tag")?.value === tag, "reopened filtered link");
  get("#browse .tag-related summary").click();
  get(`#browse .tag-related [data-sort-step="${choice.id}"]`).click();
  await until(() => get("#sort-question")?.textContent === choice.label.en, "related local guide entry");
  get("#sort-steps " + link("selector")).click();
  await until(() => !param("step") && get("#browse-tag")?.value === tag && param("category") === "general", "returned to filtered items");
  const select = get("#browse-tag");
  select.value = "";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => !param("tag") && get('#browse [data-category="general"][aria-pressed="true"]'), "cleared tag only");

  location.hash = "#guide?area=taipei&lang=en&item=bamboo-shoot-husk&date=2026-12-03";
  await until(() => get('#answer [data-tags="rule"] a'), "explicit municipal rule topics");
  location.hash = "#guide?area=pingtung&lang=en&item=peanut-shell&date=2026-12-03";
  await until(() => get('#answer [data-tags="shared"] a'), "item-specific guide inference");
  assert.ok(!get('#answer [data-tags="matched"]'), "item-specific inference was treated as a general tag rule");
}

try {
  await init();
  guide = await (await fetch("/data/guide.json")).json();
  ({ items } = await (await fetch("/data/search.json")).json());
  await Promise.all(guide.areas.map(loadMunicipality));
  const coverage = auditCatalog();
  auditExceptions();
  auditNewLocalInstructions();
  await auditInterface();
  await fetch("/__result", { method: "POST", body: JSON.stringify({ pairs: guide.areas.length * (items.length + guide.source_groups.length), coverage }) });
} catch (e) {
  await fetch("/__result", { method: "POST", body: JSON.stringify({ error: e.stack || e.message }) });
}
