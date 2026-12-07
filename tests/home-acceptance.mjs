const realDate = Date;
let instant = realDate.parse("2026-12-08T00:15:00+08:00");
window.Date = class extends realDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
};

const get = id => document.getElementById(id);
const require = (value, message) => { if (!value) throw new Error(message); };
async function waitFor(check, label) {
    const deadline = performance.now() + 9000;
    while (!check()) {
        if (performance.now() > deadline) throw Error("Timed out waiting for " + label + " at " + location.hash +
            " (" + (get("home-today")?.dataset.status || document.querySelector("[role=alert]")?.textContent || "") + ")");
        await new Promise(done => setTimeout(done, 15));
    }
}
function route(link) {
    const [view, search] = link.hash.slice(1).split("?");
    return {view, params: new URLSearchParams(search)};
}
const materials = () => [...get("home-today").querySelectorAll("[data-stream]")].map(row => row.dataset.stream).sort().join(",");
const active = () => get("navigation")?.querySelector('[aria-current="page"]');
const status = () => get("home-today")?.dataset.status;
const visible = element => Boolean(element?.getClientRects().length);
let scenario = 0;
async function home(day, area, lang, district) {
    instant = realDate.parse(day + "T00:15:00+08:00");
    require(new realDate(instant).toISOString().slice(0, 10) !== day, "fixture must straddle UTC midnight");
    const args = new URLSearchParams({area, lang, date: new realDate(Date.UTC(2000, 0, ++scenario)).toISOString().slice(0, 10)});
    if (district !== undefined) args.set("district", district);
    location.hash = "home?" + args;
    await waitFor(() => route(get("area")).params.get("area") === area && document.documentElement.lang === lang &&
        !get("home-page")?.hidden && get("home-date")?.dateTime === day &&
        (district === undefined || (route(get("area")).params.get("district") || "") === district),
        "home date " + day + " for " + area + " in " + lang);
}
function serviceLinks(area, language) {
    const links = [...get("home-services").querySelectorAll("a")];
    const byView = new Map(links.map(a => [route(a).view, a]));
    for (const view of ["guide", "trucks", "bulky"]) {
        const link = byView.get(view);
        require(link?.textContent.trim(), "missing named " + view + " service");
        const {params} = route(link);
        require(params.get("area") === area && params.get("lang") === language, view + " lost the current area/language");
    }
    const labels = [...get("home-today").querySelectorAll("[data-stream]")].map(row => row.querySelector("[data-waste-type]"));
    if (labels.length === 3) {
        require(labels.every(Boolean), "missing waste category labels");
        const colors = new Set(labels.map(label => getComputedStyle(label).color));
        const bulky = byView.get("bulky");
        colors.add(getComputedStyle(bulky.querySelector(".symbol")).color);
        require(colors.size === 4, "each waste category should have its own color");
        require([...labels].every(label => label.querySelector('svg[aria-hidden="true"] path')), "missing category icon");
    }
    return byView;
}

async function audit() {
    require(location.pathname === "/", "the default journey must start at the actual root");
    await waitFor(() => get("home-page")?.querySelector("h1")?.textContent.trim() && !get("home-page").hidden &&
        active() && route(active()).view === "home", "root front page");
    require(get("home-date") instanceof HTMLTimeElement && get("home-date").dateTime, "missing a machine-readable home date");
    const board = get("home-today").closest(".home-board");
    require(board && board.contains(get("home-date")) && board.contains(get("home-point-open")) &&
        visible(get("home-point-open")), "the collection overview should offer nearby pickups before saving a home");
    require(!get("home-page").querySelector('[href*="location=choose"], #home-district'),
        "the overview repeats the top bar’s location picker");
    const brand = get("brand");
    require(route(brand).view === "home", "brand does not return home");
    require(brand.querySelector('[lang="en"]').innerText === "Elise, Wait!" &&
        brand.querySelector('[lang="zh-Hant-TW"]').innerText === "愛麗絲，小等一下！", "incorrect bilingual project name");
    const guide = await (await fetch("/data/guide.json")).json();
    const cal = guide.calendars.taipei;
    const languages = ["en", "zh-Hant-TW"];
    const all = "food,garbage,recycling";
    const headings = [];
    for (const lang of languages) {
        for (const [day, expected] of [
            ["2026-12-07", "scheduled"], ["2026-12-08", "scheduled"], ["2026-12-09", "off"],
            ["2026-02-16", "special"], ["2026-02-17", "suspended"],
        ]) {
            await home(day, "taipei", lang);
            await waitFor(() => status() === expected, "Taipei " + expected);
            require(materials() === (expected === "scheduled" ? all : ""), "Taipei streams for " + expected);
            const weekday = new realDate(day + "T12:00:00+08:00").getUTCDay() || 7;
            for (const group of cal.recycling_group) {
                const visible = get("home-today").textContent.includes(group.name[lang]);
                require(visible === (expected === "scheduled" && group.days.includes(weekday)),
                    "incorrect recycling group " + group.name[lang] + " for " + day);
            }
            const exception = cal.exception.find(row => row.dates.includes(day));
            const expectedURL = exception?.source_url || cal.source_url;
            require(get("home-source")?.href === expectedURL, "missing official source for " + day);
            serviceLinks("taipei", lang);
        }
        require(document.title.endsWith(lang === "en" ? "Elise, Wait!" : "愛麗絲，小等一下！"), "incorrect localized page title");
        headings.push(get("home-page").querySelector("h1").textContent.trim());
    }
    require(headings[0] !== headings[1], "home heading did not change language");

    // A page kept open across midnight should pick up Wednesday's day off without navigation.
    instant = realDate.parse("2026-12-08T23:59:59.600+08:00");
    location.hash = "home?area=taipei&lang=en";
    await waitFor(() => get("home-date")?.dateTime === "2026-12-08" && status() === "scheduled", "Tuesday before midnight");
    instant = realDate.parse("2026-12-09T00:00:00.025+08:00");
    await waitFor(() => get("home-date")?.dateTime === "2026-12-09" && status() === "off", "automatic midnight rollover");
    require(!materials(), "previous day's materials stayed visible after midnight");

    const date = "2026-12-13"; // Sunday. Routes provide all, some, or none of the three streams.
    await home(date, "new-taipei", "en");
    const area = guide.areas.find(row => row.id === "new-taipei");
    const snapshot = await (await fetch("/data/snapshots/" + area.schedule_source + ".json")).json();
    const districts = new Map();
    for (const row of snapshot.records) {
        if (!row.district) continue;
        if (!districts.has(row.district)) districts.set(row.district, new Set());
        for (const [stream, weekdays] of Object.entries(row.days)) {
            if (weekdays.includes(7)) districts.get(row.district).add(stream);
        }
    }
    await waitFor(() => status() === "scheduled", "New Taipei route coverage");
    require(materials() === all && /some stops/i.test(get("home-today").querySelector(".home-scope")?.textContent || ""),
        "missing stop-specific qualification");
    require(get("home-source").href === snapshot.catalog, "New Taipei's daily material list needs its schedule source");
    const distinct = new Map();
    for (const [district, streams] of districts) distinct.set([...streams].sort().join(","), district);
    require(distinct.size > 1, "the fixture needs districts with different Sunday schedules");
    for (const [expectedStreams, district] of distinct) {
        get("area").click();
        await waitFor(() => visible(get("location-district")) && !visible(get("home-page")), "district choices from the top bar");
        const select = get("location-district");
        select.value = district;
        select.dispatchEvent(new Event("change", {bubbles: true}));
        get("location-confirm").click();
        await waitFor(() => !visible(get("location-form")) && route(get("area")).params.get("district") === district &&
            status() === (expectedStreams ? "scheduled" : "off") && materials() === expectedStreams,
            "route-derived materials for " + district);
    }

    const bulkyLink = serviceLinks("new-taipei", "en").get("bulky");
    require(route(bulkyLink).params.get("district") === [...distinct.values()].at(-1), "bulky pickup lost the home district");
    bulkyLink.click();
    const booking = () => get("bulky-page");
    await waitFor(() => !booking().hidden && get("bulky-district")?.value && booking().querySelector('[data-kind="online"]'), "local pickup guide");
    const form = booking().querySelector('[data-kind="online"] .button');
    require(new URL(form.href).hostname === "hfas.ntpc.gov.tw", "New Taipei booking form");
    require(booking().querySelector(".bulky-instructions")?.innerText.length > 100, "missing on-page preparation and pickup instructions");
    function selectDistrict(name) {
        const picker = get("bulky-district");
        picker.value = name;
        picker.dispatchEvent(new Event("change", {bubbles: true}));
    }
    selectDistrict("板橋區");
    require(get("bulky-methods").querySelector("[data-kind]")?.dataset.kind === "online",
        "Banqiao should show the citywide reservation before district phone numbers");
    const phones = () => [...booking().querySelectorAll('[data-kind="phone"] a[href^="tel:"]')];
    require(phones().some(link => link.href.replace(/\D/g, "").endsWith("222591106")), "Banqiao direct booking number");
    get("language").click();
    await waitFor(() => document.documentElement.lang === "zh-Hant-TW" && booking().querySelector("h1")?.textContent.includes("大型廢棄物"), "Chinese pickup guide");
    require(get("bulky-district").value === "板橋區", "district did not survive language change");
    get("area").click();
    await waitFor(() => visible(get("location-area")), "city choices from bulky pickup");
    get("location-area").value = "taichung";
    get("location-area").dispatchEvent(new Event("change"));
    get("location-confirm").click();
    await waitFor(() => get("bulky-district")?.querySelector('option[value="和平區"]'), "Taichung district choices");
    require(get("bulky-district").value === "", "previous city’s district leaked");
    selectDistrict("和平區");
    require(!booking().querySelector('[data-kind="online"]'), "Heping was offered the ineligible city form");
    require(phones().some(link => link.href.replace(/\D/g, "").endsWith("425941741")), "Heping phone booking");
    location.hash = "guide?area=taipei&lang=en&item=sofa";
    await waitFor(() => get("answer")?.querySelector('a[href^="#bulky"]'), "sorting guide to bulky contacts");
    await home(date, "new-taipei", "en");

    // Each service should open in the selected city/language and offer a way home.
    for (const view of ["guide", "trucks"]) {
        serviceLinks("new-taipei", "en").get(view).click();
        await waitFor(() => active() && route(active()).view === view && get("home-page").hidden, view + " navigation");
        require(route(get("area")).params.get("area") === "new-taipei" && document.documentElement.lang === "en", "service selection changed context");
        if (view === "trucks") {
            const switcher = get("place-types");
            const choices = [...switcher.querySelectorAll("a")];
            require(choices.map(link => route(link).view).join("|") === "trucks|bins|clothing-bins", "incorrect place type order");
            require(choices.every(link => link.querySelector("strong")?.textContent && link.querySelector("small")?.textContent),
                "a place type is missing its name or purpose");
            require(switcher.querySelector("[aria-current]").hash === location.hash, "reselecting truck stops would lose the date");
            for (const type of ["bins", "clothing-bins", "trucks"]) {
                const link = switcher.querySelector(`a[href^="#${type}?"]`);
                link.focus();
                link.click();
                await waitFor(() => switcher.querySelector('[aria-current="page"]')?.hash === link.hash &&
                    location.hash === link.hash, "switch to " + type);
                require(active()?.hash === location.hash && !get("places").hidden, "Places navigation lost the selected type");
                require(document.activeElement === switcher.querySelector("[aria-current]"), "focus left the place type choices");
            }
            history.back();
            await waitFor(() => route(switcher.querySelector("[aria-current]")).view === "clothing-bins", "previous place type");
            history.forward();
            await waitFor(() => route(switcher.querySelector("[aria-current]")).view === "trucks", "next place type");
        }
        document.querySelector(".brand").click();
        await waitFor(() => !get("home-page").hidden && active() && route(active()).view === "home" &&
            get("home-date")?.dateTime === date, "brand home navigation");
    }
    for (const [day, lang] of [["2026-12-11", "en"], ["2026-12-13", "zh-Hant-TW"]]) {
        await home(day, "lienchiang", lang, "莒光鄉");
        require(status() === "unknown" && !materials(), "conflicting Juguang service must remain unverified");
        require(get("home-today").querySelector(".home-notice")?.textContent.includes(lang === "en" ? "Friday" : "週五"),
            "missing township explanation for conflicting days");
        require(get("home-source")?.hostname === "www.chukuang.gov.tw", "missing Juguang township timetable");
        require(route(serviceLinks("lienchiang", lang).get("trucks")).params.get("district") === "莒光鄉", "township link lost its scope");
    }
    await home("2026-12-10", "lienchiang", "en", "南竿鄉");
    const events = [...get("home-today").querySelectorAll(".collection-events li")];
    require(status() === "scheduled" && materials() === "food,garbage", "a recycling exchange changed regular Nangan collection");
    require(events.length === 2 && events.every(e => e.querySelector("a")?.hostname === "www.matsu-news.gov.tw")
        && events.some(e => e.textContent.includes("13:00–14:00")), "missing sourced Nangan exchange times");

    // Check the released bundle through the resident-facing page for every jurisdiction.
    const coverage = new Set();
    for (const {id} of guide.areas) {
        for (const day of ["07", "08", "09", "10", "11", "12", "13"]) {
            await home("2026-12-" + day, id, "en", "");
            if (status() === "scheduled" && materials()) { coverage.add(id); break; }
        }
        require(coverage.has(id), "no published collection day visible for " + id);
    }
    require(coverage.size === 22, "expected all 22 Taiwan cities and counties");
    for (const id of guide.bulky_areas) {
        const city = guide.areas.find(a => a.id === id);
        location.hash = "bulky?area=" + id + "&lang=en";
        await waitFor(() => get("bulky-methods") && booking().querySelector(".bulky-location")?.textContent.endsWith(city.name_en),
            "pickup instructions for " + id);
        const firstDistrict = get("bulky-district")?.options[1];
        if (firstDistrict) selectDistrict(firstDistrict.value);
        require(booking().querySelector('[data-kind="phone"], [data-kind="online"], [data-kind="in_person"]'),
            "missing actionable contact in " + id);
    }
    return {languages, taipeiStates: ["scheduled", "off", "special", "suspended"], sundayDistricts: [...distinct.values()],
        unverifiedDistrict: "莒光鄉", calendarAreas: coverage.size, bulkyGuides: guide.bulky_areas.length};
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
