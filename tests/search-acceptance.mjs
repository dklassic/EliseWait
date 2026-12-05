// Runs inside the built guide in a real browser. The test server only serves local release assets.
import {Dictionary} from "/pkg/trash_web.js";

const get = id => document.getElementById(id);
const require = (value, message) => { if (!value) throw new Error(message); };
async function waitFor(check, label) {
    const deadline = Date.now() + 10000;
    while (!check()) {
        if (Date.now() > deadline) throw new Error("timed out waiting for " + label + ": " + (document.querySelector("[role=alert]")?.textContent || location.hash));
        await new Promise(done => setTimeout(done, 20));
    }
}
function input(query) {
    get("query").value = query;
    get("query").dispatchEvent(new Event("input", {bubbles: true}));
    return ids();
}
const ids = () => [...get("matches").querySelectorAll("[data-item]")].map(row => row.dataset.item);
function checkResultCard(id, name, expectedLabel) {
    const row = get("matches").querySelector(`[data-item="${id}"]`);
    const title = row?.querySelector("strong");
    require(title?.textContent === name, "wrong localized name for " + id);
    const label = row.querySelector("small");
    require(label?.textContent.trim() && label.querySelector("svg") && row.querySelectorAll("svg").length === 1,
        "missing disposal label or extra icon for " + id);
    if (expectedLabel) require(label.textContent.trim() === expectedLabel, "wrong disposal label for " + id);
    if (!row.closest("details:not([open])")) {
        const titleBox = title.getBoundingClientRect();
        const labelBox = label.getBoundingClientRect();
        require(titleBox.right <= labelBox.left && titleBox.top < labelBox.bottom && labelBox.top < titleBox.bottom,
            "name and disposal label should be side by side for " + id);
    }
    const textOnly = text => text.replace(/\s+/g, "");
    require(textOnly(row.textContent) === textOnly(name + label.textContent)
        && !row.querySelector("time, [data-pickup-kind]"), "extra result information for " + id);
}
const phonetic = [
    ["卵學", "eggshell"], ["po2-tik8-pan5", "pet-bottle"], ["pauta", "guava"],
    ["保特平", "pet-bottle"], ["抱特瓶", "pet-bottle"], ["紫箱", "cardboard-box"],
    ["ㄅㄠˇ ㄊㄜˋ ㄆㄧㄥˊ", "pet-bottle"], ["寶特貧", "pet-bottle"],
    ["ㄅㄠˇ ㄊㄜˋ ㄆㄧㄣˊ", "pet-bottle"], ["臉棚", "washbasin"], ["ㄌㄧㄢˇ ㄆㄥˊ", "washbasin"],
];
const unknown = ["astronomical quasar", "阿爾卑斯山脈", "高速鐵路車票訂位系統"];

async function checkRegionalCoverage(dictionary, items) {
    const table = await (await fetch("/__regional-test-readings")).text();
    const characters = new Map(table.trimEnd().split("\n").map(row => {
        const [character, taiwanese, hakka] = row.split("\t");
        return [character, [taiwanese, hakka]];
    }));
    const guide = await (await fetch("/data/guide.json")).json();
    const curated = new Set(guide.authored_item_ids);
    const counts = {};
    for (const [column, language] of ["taiwanese", "hakka"].entries()) {
        counts[language] = 0;
        for (const item of items) {
            const readings = Object.values(item[language] || {}).flat();
            // Curated items guarantee at least one search key per language, including
            // inferred readings. Directory imports guarantee only attested additions.
            if (!curated.has(item.id) && !readings.length) continue;
            for (const name of [item.names["zh-Hant-TW"], ...item.aliases["zh-Hant-TW"]]) {
                const parts = Array.from(name, character => characters.get(character)?.[column]);
                if (parts.length >= 2 && parts.every(part => part && part !== "-"))
                    readings.push(parts.map(part => part.split(" ")[0]).join(" "));
            }
            const found = readings.some(query => JSON.parse(dictionary.find(query, 3)).some(hit => hit.id === item.id));
            require(found, language + " has no top-three reading for " + item.id);
            counts[language]++;
        }
    }
    return counts;
}

async function checkPickupDays() {
    await waitFor(() => get("query") && !get("query").disabled, "the built search index");
    async function inspect(area, id, query, date, lang, extra = {}) {
        const params = new URLSearchParams({area, item: id, query, date, lang, ...extra});
        const previous = get("answer").firstChild;
        location.hash = "guide?" + params;
        await waitFor(() => get("answer").firstChild !== previous
            && get("answer").querySelector("[data-pickup-kind]"), "item pickup details for " + id);
        return get("answer").querySelector("[data-pickup-kind]");
    }
    for (const lang of ["en", "zh-Hant-TW"]) {
        const en = lang === "en";
        for (const [id, name, day, next] of [
            ["newspaper", "newspaper", en ? "Mon, Fri" : "週一、週五", "2026-02-23"],
            ["paper-cup", "paper cup", en ? "Tue, Thu, Sat" : "週二、週四、週六", "2026-02-21"],
            ["alkaline-battery", "alkaline battery", en ? "Mon, Tue, Thu, Fri, Sat" : "週一、週二、週四、週五、週六", "2026-02-21"],
        ]) {
            const detail = await inspect("taipei", id, name, "2026-02-17", lang);
            require(detail.textContent.includes(day) && detail.querySelector("time")?.dateTime === next, "wrong weekday/date for " + id);
            require(get("answer").querySelector(".notice a")?.hostname === "www.dep.gov.taipei", "missing official exception source");
            const handoff = [...get("answer").querySelectorAll('a[href^="#trucks"]')].at(-1);
            require(new URLSearchParams(handoff.hash.split("?")[1]).get("date") === next, "next date not linked to timetable");
        }
        const toner = await inspect("taipei", "toner-cartridge", "碳粉匣", "2026-12-03", lang);
        checkResultCard("toner-cartridge", en ? "Toner cartridge" : "碳粉匣", en ? "Use a designated drop-off" : "送至指定回收點");
        require(toner.dataset.pickupKind === "dropoff" && !toner.querySelector("time")
            && !get("answer").querySelector('a[href^="#trucks"]'), "manufacturer take-back listed a pickup");
        for (const [area, expected] of [["taipei", en ? "Food scraps" : "廚餘"], ["new-taipei", en ? "General waste" : "一般垃圾"]]) {
            await inspect(area, "clam-shell", "clam shell", "2026-12-03", lang);
            require(get("answer").querySelector(".badge")?.textContent === expected, "clam shell stream in " + area);
        }
        await inspect("new-taipei", "thermal-receipt", "thermal receipt", "2026-12-03", lang);
        const citation = get("answer").querySelector(".source-line a");
        require(citation.href === "https://recycle.ntpc.gov.tw/Article/Index/category15"
            && citation.nextElementSibling.querySelector('[data-source-date="publisher_updated"] time')
            && citation.nextElementSibling.querySelector('[data-source-date="app_checked"] time'), "receipt source provenance");
        const fork = await inspect("taipei", "plastic-bag", "plastic bag", "2026-12-03", lang);
        checkResultCard("plastic-bag", en ? "Plastic shopping bag" : "塑膠購物袋", en ? "Choose the item’s condition" : "選擇物品狀況");
        require(fork.dataset.pickupKind === "condition" && !fork.querySelector("time"), "condition chosen implicitly");
        require(get("answer").querySelector("[data-condition=clean] time")?.dateTime === "2026-12-04"
            && get("answer").querySelector("[data-condition=soiled] time")?.dateTime === "2026-12-03", "condition-specific pickup days");
        await inspect("taipei", "plastic-bag", "plastic bag", "2026-12-04", lang);
        const currentConditions = [...get("answer").querySelectorAll("[data-condition]")].map(b => b.dataset.condition).sort();
        require(currentConditions.join(",") === "clean,soiled", "clean bag evidence must not apply to an unspecified or soiled bag");
        get("answer").querySelector("[data-condition=clean]").click();
        await waitFor(() => get("answer").querySelector('a[href*="dep-recycle.gov.taipei/"]'), "clean bag municipal source");
        await inspect("taipei", "pet-bottle", "PET bottle", "2026-12-04", lang);
        require(get("answer").querySelector('a[href*="dep-recycle.gov.taipei/"]')
            && !get("answer").querySelector("[data-condition]"), "generic PET link must open the matching city headword");
        const sofa = await inspect("taipei", "sofa", "sofa", "2026-12-03", lang);
        checkResultCard("sofa", en ? "Sofa" : "沙發", en ? "Book a pickup" : "預約清運");
        const bulkyLink = () => get("answer").querySelector('a[href^="#bulky"]');
        require(sofa.dataset.pickupKind === "booking" && !sofa.querySelector("time") && new URLSearchParams(bulkyLink().hash.split("?")[1]).get("category") === "furniture", "sofa booking or furniture handoff");
        await inspect("taipei", "bicycle", "bicycle", "2026-12-03", lang, {district: "松山區"});
        const bikeParams = new URLSearchParams(bulkyLink().hash.split("?")[1]);
        require(bikeParams.get("category") === "bicycles" && bikeParams.get("district") === "松山區", "bicycle category or location lost at booking handoff");
        for (const area of ["taipei", "new-taipei"]) {
            const detail = await inspect(area, "mattress", en ? "spring mattress" : "彈簧床墊", "2026-12-03", lang);
            require(detail.dataset.pickupKind === "booking" && !detail.querySelector("time")
                && new URLSearchParams(bulkyLink().hash.split("?")[1]).get("category") === "mattress", area + " mattress booking");
        }
        const mattress = await inspect("kaohsiung", "mattress", en ? "mattress" : "床墊", "2026-12-03", lang, {district: "鳳山區"});
        const localMattress = bulkyLink();
        require(mattress.dataset.pickupKind === "booking" && !mattress.querySelector("time")
            && new URLSearchParams(localMattress?.hash.split("?")[1]).get("category") === "mattress",
            "Kaohsiung mattress should open booking options without assigning a pickup date");
        localMattress.click();
        await waitFor(() => get("bulky-item-type")?.value === "mattress" && get("bulky-district")?.value === "鳳山區", "Kaohsiung district mattress options");
        const district = await inspect("new-taipei", "pet-bottle", "PET bottle", "2026-12-02", lang, {district: "石門區"});
        require(district.textContent.includes(en ? "Some stops in Shimen" : "石門區部分站點") && district.textContent.includes(en ? "Next regular pickup" : "下個例行收運日") && district.querySelector("time")?.dateTime === "2026-12-03", "route union unqualified or weekday incorrect");
        const village = await inspect("new-taipei", "pet-bottle", "PET bottle", "2026-12-02", lang, {district: "石門區", village: "富基里"});
        require(village.dataset.pickupKind === "stop" && !village.querySelector("time"), "citywide date leaked into village");
        const kinmenBottle = await inspect("kinmen", "pet-bottle", "PET bottle", "2026-12-03", lang);
        require(get("answer").querySelector(".badge")?.textContent === (en ? "Recycling" : "資源回收")
            && get("answer").querySelector(".source-line a")?.hostname === "kepb.kinmen.gov.tw"
            && kinmenBottle.textContent.includes(en ? "Some stops" : "部分站點"),
            "Kinmen PET needs the county rule and a pickup scope");
    }
    return {ok: true};
}

async function checkSourceDirectory() {
    for (const lang of ["en", "zh-Hant-TW"]) {
        const old = get("source-query");
        location.hash = "sources?area=new-taipei&lang=" + lang;
        await waitFor(() => get("source-query") && get("source-query") !== old, "source directory in " + lang);
        const filter = get("source-query");
        for (const [language, headword] of [["taiwanese", "菝仔"], ["hakka", "朳仔"]]) {
            const directory = document.querySelector(`[data-regional-list="${language}"]`);
            require(directory?.textContent.includes(headword) &&
                directory.querySelector('a[href*="item=spinach"]'), "missing regional headword directory");
        }
        const search = term => {
            filter.value = term;
            filter.dispatchEvent(new Event("input"));
            return [...document.querySelectorAll(".source-records li")];
        };
        const matches = search("category15");
        require(matches.length === 1, "classification source not uniquely searchable by URL");
        const record = matches[0];
        for (const kind of ["publisher_published", "publisher_updated", "app_updated", "app_checked"])
            require(record.querySelector(`[data-source-date="${kind}"] time`)?.dateTime, "missing source record date: " + kind);
        require(record.querySelector('[data-source-date="publisher_published"] time').dateTime === "2019-12-18",
            "article's original publication date lost");
        require(search("dep-recycle.gov.taipei/page/recycle/index.aspx?page=102").length === 0, "area filter leaked Taipei sources");
        const scope = get("source-scope");
        scope.value = "all";
        scope.dispatchEvent(new Event("change"));
        const unknown = document.querySelector('.source-records li [data-source-date="publisher_updated"]');
        require(unknown && !unknown.querySelector("time") && unknown.textContent.includes(lang === "en" ? "Unconfirmed" : "未確認"),
            "unknown publisher revision rendered as a date");
    }
}

async function audit() {
    await waitFor(() => get("query") && !get("query").disabled, "the built search index");
    location.hash = "guide?area=new-taipei&date=2026-12-05&lang=zh-Hant-TW";
    await waitFor(() => get("area-place").textContent === "新北市" && !get("query").disabled, "New Taipei catalog");
    for (const [query, id, label] of [
        ["免洗叉子", "municipal-a4be583036b0cbc380e8", "塑膠叉子"],
        ["免洗刀子", "municipal-e6c692fa188d07523414", "塑膠刀子"],
    ]) {
        require(input(query)[0] === id, "first individual result for " + query);
        get("matches").querySelector(`[data-item="${id}"]`).click();
        await waitFor(() => get("answer").querySelector("h2")?.textContent === label &&
            get("answer").querySelector(".disposal-instruction")?.textContent.includes("回收車") &&
            get("answer").querySelector('a[href*="recycle.ntpc.gov.tw/Article/Index/category16"]'),
            "published New Taipei handoff for " + query);
    }
    const index = await (await fetch("/data/search.json")).json();
    const forms = new Set(index.items.flatMap(item => [
        ...Object.values(item.names), ...Object.values(item.aliases).flat(),
        ...Object.values(item.common_typos).flat(),
    ]));
    for (const [q] of phonetic) require(!forms.has(q), "held-out query entered the dictionary: " + q);
    const dictionary = new Dictionary(JSON.stringify(index));
    const normalized = s => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const names = Map.groupBy(index.items.flatMap(item =>
        [...new Set(Object.values(item.names).map(normalized))].map(name => ({name, id:item.id}))), row => row.name);
    const regional = await checkRegionalCoverage(dictionary, index.items);
    const ablate = (q, limit) => JSON.parse(dictionary.find_with_phonetics(q, limit, false)).map(h => h.id);
    const locales = [];
    for (const language of ["zh-Hant-TW", "en"]) {
        location.hash = "guide?area=taipei&date=2026-12-03&lang=" + language;
        const city = language === "en" ? "Taipei City" : "臺北市";
        await waitFor(() => document.documentElement.lang === language && get("area-place").textContent === city && !get("query").disabled, language);
        const report = {language, canonicalNames: 0, phoneticTop3: 0, withoutPhoneticsTop3: 0,
            phoneticQueries: phonetic.length, unrelatedQueries: unknown.length, falseSuggestions: 0, withoutPhoneticsFalseSuggestions: 0};
        for (const item of index.items) {
            for (const name of Object.values(item.names)) {
                const matches = names.get(normalized(name));
                const hits = JSON.parse(dictionary.find(name, matches.length));
                require(hits.some(hit => hit.id === item.id), "canonical " + name + " missing from exact matches");
                report.canonicalNames++;
            }
        }
        for (const [q, expected] of phonetic) {
            if (input(q).slice(0, 3).includes(expected)) report.phoneticTop3++;
            if (ablate(q, 3).includes(expected)) report.withoutPhoneticsTop3++;
            require(get("answer").textContent === "", "suggestion automatically opened an answer");
        }
        require(report.phoneticTop3 === phonetic.length, JSON.stringify(report));
        for (const q of unknown) {
            report.falseSuggestions += Number(input(q).length > 0);
            report.withoutPhoneticsFalseSuggestions += Number(ablate(q, 10).length > 0);
            require(get("answer").textContent === "", "unknown query opened an answer");
        }
        require(!report.falseSuggestions && !report.withoutPhoneticsFalseSuggestions, JSON.stringify(report));
        for (const [item, tests] of [
            ["guava", ["芭樂", "guava", "菝仔", "拔辣", "pua̍t-á", "ＰＵＡＴ８　Ａ２", "朳仔", "bad8 e2"]],
            ["pineapple", ["王梨", "ong5 lai5", "黃梨", "vong li"]],
            ["washing-machine", ["洗衫機", "se sam gi"]],
            ["spinach", ["菠薐仔", "pue ling a", "角菜", "gog coi"]],
            ["green-bell-pepper", ["大同仔", "tai5 tong5 a2"]],
            ["curtain", ["窗仔簾", "thang a li"]],
            ["apple", ["lin go"]],
            ["disposable-chopsticks", ["衛生箸", "ue sing ti"]],
            ["mobile-phone", ["手機", "行動電話", "cellphone", "mobile phone"]],
            ["pet-bottle", ["寶特瓶", "保特瓶", "PET bottle", "ＰＥＴ瓶", "寶特平", "bo tid pin"]],
            ["bottle-cap", ["寶特瓶蓋", "ＰＥＴ瓶蓋"]],
            ["bamboo-shoot-husk", ["筍殼", "bamboo shoot husks"]],
            ["mattress", ["床墊", "彈簧床墊", "mattress", "spring mattress", "ㄊㄢˊ ㄏㄨㄤˊ ㄔㄨㄤˊ ㄉㄧㄢˋ"]],
        ]) for (const q of tests) {
            require(input(q)[0] === item, q + " first result");
            if (q === (language === "en" ? "寶特瓶" : "PET bottle"))
                checkResultCard("pet-bottle", language === "en" ? "PET bottle" : "寶特瓶");
        }
        for (const [q, unrelated] of [["mug", "papaya"], ["bare", "guava"], ["jade", "guava"], ["pole", "shoes"]]) {
            require(!input(q).includes(unrelated), q + " offered an unrelated reading");
        }
        input("puat8-a2");
        checkResultCard("guava", language === "en" ? "Guava" : "芭樂");
        for (const query of ["電池", "battery", "batteries", "battrey"]) {
            require(input(query).filter(id => id.endsWith("-battery")).length >= 2, query + " ambiguity");
            require(!get("answer").textContent, query + " opened an answer");
        }
        input("手機");
        get("query").dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
        input("寶特");
        require(ids()[0] === "mobile-phone", "unfinished IME replaced results");
        get("query").value = "寶特瓶";
        get("query").dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
        require(ids()[0] === "pet-bottle", "committed IME did not replace results");
        input("plastic bag");
        get("matches").querySelector("[data-item=plastic-bag]").click();
        await waitFor(() => get("answer").querySelector("[data-condition=soiled]"), "plastic-bag condition choices");
        require(document.activeElement === get("answer").querySelector("h2"), "opening an item lost keyboard focus");
        get("answer").querySelector("[data-close]").click();
        await waitFor(() => document.activeElement?.dataset.item === "plastic-bag", "return focus to the matching item");
        document.activeElement.click();
        await waitFor(() => get("answer").querySelector("[data-condition=soiled]"), "reopened item details");
        require(!get("answer").querySelector(".badge"), "unknown condition opened a disposal stream");
        get("answer").querySelector("[data-condition=soiled]").click();
        const stream = () => get("answer").querySelector(".badge")?.textContent;
        await waitFor(() => stream() === (language === "en" ? "General waste" : "一般垃圾"), "soiled plastic bag");
        input("筍殼");
        get("matches").querySelector("[data-item=bamboo-shoot-husk]").click();
        await waitFor(() => stream() === (language === "en" ? "Food scraps" : "廚餘"), "Taipei food scraps");
        get("area").click();
        await waitFor(() => get("location-area"), "city picker");
        get("location-area").value = "new-taipei";
        get("location-area").dispatchEvent(new Event("change", {bubbles: true}));
        get("location-confirm").click();
        await waitFor(() => stream() === (language === "en" ? "General waste" : "一般垃圾"), "New Taipei general waste");
        locales.push(report);
    }
    for (const language of ["zh-Hant-TW", "en"]) {
        const en = language === "en";
        const params = new URLSearchParams({area: "new-taipei", district: "三重區", lang: language, date: "2026-12-04", query: "Lamp"});
        location.hash = "guide?" + params;
        await waitFor(() => document.documentElement.lang === language && ids().includes("ntpc-desk-lamp"), "New Taipei lamp results");
        get("matches").querySelector("[data-more]")?.click();
        const recyclingTruck = en ? "Recycling truck" : "資源回收車";
        checkResultCard("compact-fluorescent", en ? "Compact fluorescent bulb" : "省電燈泡", recyclingTruck);
        checkResultCard("ntpc-desk-lamp", en ? "Desk lamp" : "檯燈", recyclingTruck);
        checkResultCard("led-tube", en ? "LED tube light" : "LED燈管", recyclingTruck);
        checkResultCard("ntpc-led-desk-lamp", en ? "LED desk lamp" : "LED檯燈", recyclingTruck);
    }
    await checkSourceDirectory();
    dictionary.free();
    return {locales, regional};
}
try {
    const params = new URLSearchParams(location.hash.split("?")[1]);
    const report = params.get("audit") === "pickup-days" ? await checkPickupDays() : await audit();
    await fetch("/__result", {method: "POST", body: JSON.stringify(report)});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
