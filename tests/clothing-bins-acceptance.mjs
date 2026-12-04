const find = selector => document.querySelector(selector);
const binLink = 'a[href^="#clothing-bins"]';
const rows = () => [...document.querySelectorAll("#listing [data-bin-id]")];
function check(value, message) {
    if (!value) throw Error(message);
}
async function waitFor(read, label) {
    const limit = Date.now() + 7000;
    while (!read()) {
        if (Date.now() > limit) throw Error("Timed out waiting for " + label + " at " + location.hash);
        await new Promise(resolve => setTimeout(resolve, 20));
    }
}
function input(selector, value, event = "input") {
    const element = find(selector);
    element.value = value;
    element.dispatchEvent(new Event(event, {bubbles: true}));
}
const total = () => Number(find("#listing h3")?.textContent.split("/").at(-1).trim()) || 0;

async function audit() {
    await waitFor(() => find("#query") && !find("#query").disabled, "guide search");
    for (const phrase of ["clothing bin", "舊衣回收箱"]) {
        input("#query", phrase);
        check(find("#matches " + binLink), "Missing finder shortcut for " + phrase);
    }
    find("#matches " + binLink).click();
    await waitFor(() => rows().length, "Taipei clothing-bin list");
    const guide = await (await fetch("./data/guide.json")).json();
    const taipei = guide.areas.find(a => a.id === "taipei");
    const snap = await (await fetch("./data/snapshots/" + taipei.clothing_bins_source + ".json")).json();
    const mapped = snap.records.filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
    check(total() === snap.records.length, "Directory omitted published addresses");
    check(find('#place-panel .source-line a').href === snap.catalog, "Missing municipal attribution");
    const point = mapped[0];
    input("#district", point.district, "change");
    check(total() === snap.records.filter(r => r.district === point.district).length, "Incorrect district results");
    input("#place-query", point.operator);
    check(rows().every(el => el.textContent.includes(point.operator)) && total() > 0, "Operator filter failed");
    input("#place-query", "");
    input("#district", "", "change");

    Object.defineProperty(navigator, "geolocation", {configurable: true, value: {
        getCurrentPosition(_success, fail) { fail({code: 1}); },
    }});
    find("#locate").click();
    check(find("#geo-status").textContent.includes("Location unavailable"), "Missing location fallback");
    const map = find("#place-map");
    const bounds = map.getBoundingClientRect();
    map.dispatchEvent(new MouseEvent("click", {bubbles: true, view: window,
        clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2}));
    check(find("#geo-status").textContent.includes("selected map point") &&
        rows()[0].textContent.includes("straight-line distance"), "Map origin failed without location permission");

    Object.defineProperty(navigator, "geolocation", {configurable: true, value: {
        getCurrentPosition(success) { success({coords: {latitude: point.lat, longitude: point.lon}}); },
    }});
    find("#locate").click();
    const first = rows()[0];
    check(first.textContent.includes("0 m straight-line distance"), "Closest mapped bin should be zero metres away");
    check(first.querySelector('a[href*="google.com/maps/dir/"]'), "Missing walking directions for mapped bin");
    first.querySelector("[data-map-bin]").click();
    await waitFor(() => find("#place-map .leaflet-popup-content"), "selected bin popup");
    check(find("#place-map .leaflet-popup-content").textContent.includes(first.querySelector("strong").textContent),
        "Popup and list refer to different bins");
    const unresolved = snap.records.find(r => r.lat === null && r.lon === null);
    if (unresolved) {
        input("#place-query", unresolved.addr);
        const record = rows().find(row => row.dataset.binId === unresolved.id);
        check(record?.textContent.includes("Address only") && !record.textContent.includes("straight-line distance") &&
            !record.querySelector("[data-map-bin]"), "Unlocated address reported a geographic result");
    }

    location.hash = "guide?area=taipei&lang=en&item=t-shirt&condition=wearable";
    await waitFor(() => find("#answer " + binLink), "wearable clothing handoff");
    location.hash = "guide?area=taipei&lang=en&item=t-shirt&condition=damaged";
    await waitFor(() => find("#answer .badge")?.textContent === "General waste", "damaged clothing verdict");
    check(!find("#answer " + binLink), "Damaged clothing offered a bin");
    let localDirectories = 0;
    for (const area of guide.areas) {
        location.hash = "clothing-bins?area=" + area.id + "&lang=en&district=";
        const source = area.clothing_bins_source;
        await waitFor(() => find("#places .eyebrow")?.textContent === area.name_en, "selected area " + area.id);
        if (!source) {
            const target = area.clothing_bins_url || guide.clothing_bins.source_url;
            await waitFor(() => !find("#listing") && [...document.querySelectorAll("#place-panel a")].some(a => a.href === target), "official guidance for " + area.id);
            check(!find("#listing") && !find("#place-map"), "Unexpected inventory in " + area.id);
            continue;
        }
        localDirectories++;
        const inventory = await (await fetch("./data/snapshots/" + source + ".json")).json();
        await waitFor(() => total() === inventory.records.length && find("#place-panel .source-line a")?.href === inventory.catalog,
            "local inventory for " + area.id);
        if (inventory.coverage) check(find("#place-panel .coverage")?.textContent === inventory.coverage.en, "Missing scope for " + area.id);
        const hasPins = inventory.records.some(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
        check(Boolean(find("#place-map")) === hasPins && Boolean(find("#locate")) === hasPins, "Wrong map controls for " + area.id);
        if (!inventory.records.length) {
            check(rows().length === 0, "An empty permit register displayed a clothing bin in " + area.id);
            continue;
        }
        const example = inventory.records.find(r => r.note) || inventory.records[0];
        input("#place-query", example.addr);
        const result = rows().find(el => el.dataset.binId === example.id);
        check(result && result.textContent.includes(example.addr), "Placement search failed in " + area.id);
        if (example.note) check(result.textContent.includes(example.note.en), "Missing site instructions in " + area.id);
        if (area.id === "new-taipei") {
            input("#place-query", "新北市三重區溪尾街27巷20號對面");
            check(rows().some(el => el.textContent.includes("1327")), "Full municipal address omitted permit 1327");
        }
        const directions = result.querySelector('a[href*="google.com/maps/dir/"]');
        check(Boolean(directions) === Number.isFinite(example.lat), "Wrong directions availability in " + area.id);
    }
    check(guide.areas.length === 22 && guide.areas.some(a => a.id === "new-taipei" && a.clothing_bins_source),
        "Missing New Taipei or incomplete municipal coverage audit");
    return {listed: snap.records.length, mapped: mapped.length, localDirectories, jurisdictions: guide.areas.length};
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack})});
}
