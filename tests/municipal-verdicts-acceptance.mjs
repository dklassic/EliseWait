import init, { resolve_rules } from "/pkg/trash_web.js";
import { municipalRules } from "/guide-rules.js";
import { districtsForArea } from "/location-boundaries.js";

const assert = {
  ok(value, msg) { if (!value) throw Error(msg || "expected a result"); },
  equal(value, expected, msg) { if (value !== expected) throw Error(msg || JSON.stringify({ value, expected })); },
  deepEqual(value, expected) { this.equal(JSON.stringify(value), JSON.stringify(expected)); },
};

let guide, items;
function municipality(areaId) {
  const { file, choices } = municipalRules(guide, guide.areas.find(a => a.id === areaId));
  const rows = Map.groupBy(file.rule, row => row.item);
  return { choices, resolve(item, district, condition, date = "2026-12-03") {
    const subset = { ...file, rule: rows.get(item) };
    return JSON.parse(resolve_rules(JSON.stringify(subset), areaId, item, date, district, undefined, condition));
  } };
}

function auditCatalog() {
  assert.equal(guide.areas.length, 22);
  const coverage = {};
  for (const area of guide.areas) {
    const evidence = { named: 0, inferred: 0, national: 0, confirmationOnly: [], conditional: 0 };
    coverage[area.id] = evidence;
    const { resolve, choices } = municipality(area.id);
    for (const item of items) {
      const label = area.id + "/" + item.id;
      const matches = resolve(item.id);
      assert.ok(matches.length, label);
      for (const row of matches) {
        assert.ok(guide.source_records[row.source_url], label + " source");
        assert.ok(row.instructions.en && row.instructions["zh-Hant-TW"], label);
        if (row.guide_choice) {
          assert.equal(row.source_url, choices.get(row.guide_choice).source_url, label);
          assert.equal(row.instructions.en, choices.get(row.guide_choice).guidance.en);
          assert.equal(row.instructions["zh-Hant-TW"], choices.get(row.guide_choice).guidance["zh-Hant-TW"]);
        }
      }
      const local = matches.filter(row => !row.guide_choice?.startsWith("national-"));
      if (local.some(row => !row.guide_choice || row.listed)) evidence.named++;
      else if (local.length) evidence.inferred++;
      else evidence.national++;
      if (matches.every(row => row.stream === "check")) evidence.confirmationOnly.push(item.id);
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

function auditExceptions() {
  const keelung = municipality("keelung").resolve("guava")[0];
  assert.equal(keelung.stream, "general");
  assert.ok(keelung.guide_choice && !keelung.listed);
  const hualien = municipality("hualien").resolve("guava")[0];
  assert.equal(hualien.stream, "food");
  assert.ok(hualien.listed);
  const changhua = municipality("changhua");
  assert.deepEqual(changhua.resolve("suitcase", "員林市").map(r => r.stream), ["recycling"]);
  assert.deepEqual(changhua.resolve("suitcase", "彰化市").map(r => r.stream), ["general"]);
  const straw = municipality("chiayi-city");
  assert.deepEqual(straw.resolve("plastic-straw").map(r => r.stream).sort(), ["general", "recycling"]);
  assert.equal(straw.resolve("plastic-straw", undefined, "clean")[0].stream, "recycling");
  const taoyuan = municipality("taoyuan");
  assert.deepEqual(taoyuan.resolve("plastic-bag").map(r => r.condition).sort(), ["clean", "dirty"]);
  assert.equal(taoyuan.resolve("plastic-bag", undefined, "dirty")[0].stream, "general");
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
  location.hash = "#guide?area=changhua&lang=en&item=suitcase&date=2026-12-03";
  await until(() => answer.querySelector("#subdivision-form"), "district picker");
  const form = answer.querySelector("form");
  const select = form.elements.location;
  assert.equal([...select.options].find(o => o.value === "員林市").text, "Yuanlin City");
  select.value = "員林市";
  form.requestSubmit();
  await until(() => answer.querySelector(".badge")?.textContent === "Recycling", "Yuanlin verdict");
  location.hash = "#guide?area=changhua&lang=en&item=suitcase&district=Changhua+City&date=2026-12-03";
  await until(() => answer.querySelector(".badge")?.textContent === "General waste", "Changhua verdict");
  location.hash = "#guide?area=keelung&district=仁愛區&lang=zh-Hant-TW&item=guava&date=2026-12-03";
  await until(() => answer.querySelector(".verdict-basis a"), "local inference");
  assert.ok(answer.querySelector(".verdict-basis").textContent.includes("芭樂"));
  answer.querySelector(".verdict-basis a").click();
  await until(() => document.querySelector("#sort-question")?.textContent.includes("生"), "linked guide step");
  await auditTagBrowsing(until);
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
  await until(() => get("#browse-tag")?.selectedOptions[0].text === label.en, "English tag link");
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
  assert.ok(!get('#answer [data-tags="matched"]'), "listed verdict was attributed to tag inference");
  assert.ok(!get('#answer [data-tags="shared"]'), "listed verdict was attributed to a shared characteristic");
  location.hash = shared.hash;
  await until(() => get('#browse [data-item="guava"]') && get("#browse-tag")?.value === tag, "reopened filtered link");
  get("#browse .tag-related summary").click();
  get(`#browse .tag-related [data-sort-step="${choice.id}"]`).click();
  await until(() => get("#sort-question")?.textContent === choice.label.en, "related local guide entry");
  get("#sort-steps " + link("selector")).click();
  await until(() => get("#browse-tag")?.value === tag && param("category") === "general", "returned to filtered items");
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
  const coverage = auditCatalog();
  auditExceptions();
  await auditInterface();
  await fetch("/__result", { method: "POST", body: JSON.stringify({ pairs: guide.areas.length * items.length, coverage }) });
} catch (e) {
  await fetch("/__result", { method: "POST", body: JSON.stringify({ error: e.stack || e.message }) });
}
