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
    const city = area === "taipei" ? "Taipei City" : "New Taipei City";
    await until(() => get("area-place")?.textContent === city && visible(get("stop-list-details")) && button(ids[0]), "tracker stop " + ids[0]);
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
    check(first.every((row, index) => (row.querySelector("[data-save]").getAttribute("aria-pressed") === "true") === (index < 2)),
        "Only saved, upcoming pickups should be marked as saved");
    for (const index of [0, 2]) {
        const button = first[index].querySelector("[data-save]");
        const saved = index === 0;
        for (const expected of [!saved, saved]) {
            button.click();
            const stored = JSON.parse(localStorage.getItem("tw-guide-stops"));
            check(Boolean(stored[button.dataset.area + "|" + button.dataset.save]) === expected &&
                button.getAttribute("aria-pressed") === String(expected), "Preview toggle should persist and reflect the change");
            const rows = [...get("home-nearby-results").querySelectorAll("li[data-stop-id]")];
            check(rows.length === first.length && rows.every((row, i) => row === first[i]) && visible(button),
                "Preview rows should stay in place so the same button can undo a tap");
        }
    }
    const noPin = first.map(row => row.dataset.stopId);

    localStorage.setItem("tw-guide-home-point", JSON.stringify({area: "taipei", district: "信義區", lat: 25.033964, lon: 121.564472}));
    window.dispatchEvent(new StorageEvent("storage", {key: "tw-guide-home-point"}));
    await until(() => get("nearby-next")?.querySelector("li[data-distance]"), "the home point to take effect");
    const pinnedRows = await readPreview();
    check(Number(pinnedRows[0].dataset.distance) > 1000 && Number(pinnedRows[1].dataset.distance) > 1000,
        "Saved stops outside the local search radius should remain ahead of nearby pickups");
    const pinned = pinnedRows.map(row => row.dataset.stopId);

    get("nearby-full").click();
    await until(() => visible(get("nearby-distance")) && get("home-nearby-results").dataset.nearbyStatus === "ready", "the full timetable");
    for (const [id, value] of [["nearby-distance", "Infinity"], ["nearby-sort", "distance"]]) {
        get(id).value = value;
        get(id).dispatchEvent(new Event("change", {bubbles: true}));
    }
    get("nearby-show-past").click();
    const timetable = get("home-nearby-results");
    // Both municipalities publish a stop with the same ID at different times.
    const market = time => timetable.querySelector(`li[data-stop-id="market"][data-time="${time}"] button[data-save="market"]`);
    const newTaipei = () => market("20:00");
    const taipei = () => market("22:00");
    check(visible(newTaipei()) && newTaipei().getAttribute("aria-pressed") === "true" &&
        visible(taipei()) && taipei().getAttribute("aria-pressed") === "false", "The timetable should reflect each municipality’s saved state");
    const times = () => [...timetable.querySelectorAll("li[data-time]")].map(row => row.dataset.time).join(",");
    const order = times();
    newTaipei().click();
    check(newTaipei()?.getAttribute("aria-pressed") === "false", "Unsaving a stop should update its button in place");
    taipei().click();
    check(taipei()?.getAttribute("aria-pressed") === "true" && newTaipei()?.getAttribute("aria-pressed") === "false",
        "Saving the Taipei stop should leave the New Taipei stop unsaved");
    check(get("nearby-distance").value === "Infinity" && get("nearby-sort").value === "distance" &&
        !get("nearby-show-past").checked && times() === order, "Toggling stops should preserve the filtered timetable");

    const changed = (await readPreview()).filter(row => row.querySelector('[data-save][aria-pressed="true"]'));
    check(changed.map(row => row.dataset.time).join(",") === "21:00,22:00", "The home preview should show the newly saved Taipei market and omit the unsaved New Taipei market");
    get("home-saved-stops-link").click();
    const savedPage = get("saved-stops-page");
    await until(() => visible(savedPage) && savedPage.querySelectorAll("[data-remove]").length === 4, "full saved stops list");
    const finished = savedPage.querySelector('[data-remove="finished"]');
    check(finished && savedPage.querySelector('[data-remove="monday-only"]'), "full list omitted inactive stops");
    finished.click();
    await until(() => !savedPage.querySelector('[data-remove="finished"]'), "remove a saved stop from its list");
    check(!JSON.parse(localStorage.getItem("tw-guide-stops"))["taipei|finished"], "removal was not persisted");
    await toggleStops("taipei", ["library", "monday-only", "market"], true);
    const ordinary = (await readPreview()).map(row => row.dataset.stopId);
    return {noPin, pinned, ordinary};
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
