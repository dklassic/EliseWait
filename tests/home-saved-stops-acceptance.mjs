const NativeDate = Date;
const instant = NativeDate.parse("2026-12-08T12:00:00+08:00");
window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
};

const get = id => document.getElementById(id);
const visible = el => Boolean(el?.getClientRects().length);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(predicate, label) {
    const deadline = performance.now() + 6000;
    while (!predicate()) {
        if (performance.now() > deadline) throw Error("Timed out waiting for " + label + " on " + location.hash);
        await new Promise(resolve => setTimeout(resolve, 20));
    }
}

async function toggleStops(area, ids, wasSaved) {
    location.hash = "trucks?area=" + area + "&lang=en&district=&date=2026-12-07";
    const button = id => get("listing")?.querySelector('[data-save="' + id + '"]');
    await until(() => visible(get("stop-list-details")) && button(ids[0]), "tracker stop " + ids[0]);
    if (!get("stop-list-details").open) get("stop-list-details").querySelector("summary").click();
    for (const id of ids) {
        check(visible(button(id)) && button(id).getAttribute("aria-pressed") === String(wasSaved), "Unexpected save state for " + id);
        button(id).click();
        await until(() => button(id)?.getAttribute("aria-pressed") === String(!wasSaved), "toggling " + id);
    }
}

async function readPreview() {
    location.hash = "home?area=taipei&lang=en&district=信義區";
    await until(() => visible(get("nearby-next")) && get("home-nearby-results").dataset.nearbyStatus === "ready", "the home pickup preview");
    const container = get("home-nearby-results");
    const details = container.querySelector(".nearby-alternatives");
    const featured = get("nearby-next").querySelectorAll("li[data-stop-id]");
    check(featured.length === 1 && details.querySelectorAll("li[data-stop-id]").length === 3, "Expected one featured site and three alternatives");
    if (!details.open) details.querySelector("summary").click();
    const rows = [...container.querySelectorAll("li[data-stop-id]")];
    check(rows.every(visible) && visible(get("nearby-full")), "Other stops and the timetable or map should remain accessible");
    return rows;
}

async function audit() {
    const taipeiFavorites = ["library", "monday-only", "finished"];
    await toggleStops("taipei", taipeiFavorites, false);
    await toggleStops("new-taipei", ["market"], false);
    const first = await readPreview();
    check(!localStorage.getItem("tw-guide-home-point") && first.every(row => !row.hasAttribute("data-distance")),
        "A preview without a home point should omit home distances");
    check(first[0].textContent.includes("New Taipei"), "The favorite in a different municipality should identify its city");
    check(first.every((row, index) => Boolean(row.querySelector(".nearby-saved")) === (index < 2)),
        "Only saved, upcoming pickups should have the saved label");
    const noPin = first.map(row => row.dataset.stopId);

    localStorage.setItem("tw-guide-home-point", JSON.stringify({area: "taipei", district: "信義區", lat: 25.033964, lon: 121.564472}));
    window.dispatchEvent(new StorageEvent("storage", {key: "tw-guide-home-point"}));
    await until(() => get("nearby-next")?.querySelector("li[data-distance]"), "the home point to take effect");
    const pinnedRows = await readPreview();
    check(Number(pinnedRows[0].dataset.distance) > 1000 && Number(pinnedRows[1].dataset.distance) > 1000,
        "Saved stops outside the local search radius should remain ahead of nearby pickups");
    const pinned = pinnedRows.map(row => row.dataset.stopId);

    await toggleStops("new-taipei", ["market"], true);
    await toggleStops("taipei", taipeiFavorites, true);
    const ordinary = (await readPreview()).map(row => row.dataset.stopId);
    return {noPin, pinned, ordinary};
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
