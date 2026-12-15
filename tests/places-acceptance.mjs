const get = id => document.getElementById(id);
const require = (value, message) => { if (!value) throw new Error(message); };
async function waitFor(check, label) {
    const deadline = performance.now() + 8000;
    while (!check()) {
        if (performance.now() > deadline) throw new Error("timed out waiting for " + label + ": " + location.hash);
        await new Promise(done => setTimeout(done, 15));
    }
}
const displayed = () => [...get("listing").querySelectorAll("article.place-row")];
const total = () => Number(get("listing").querySelector("h3").textContent.split("/").at(-1).trim());
function change(element, value) {
    element.value = value;
    element.dispatchEvent(new Event("change", {bubbles: true}));
}

async function audit() {
    const report = {};
    await waitFor(() => get("answer")?.querySelector('a[href^="#trucks"]'), "PET bottle handoff");
    const primary = get("answer").querySelector('a[href^="#trucks"]');
    require(primary.classList.contains("primary") && primary.hash.includes("date=2026-02-21"), "primary action ignored holiday");
    get("answer").querySelector("[data-change-date]").click();
    await waitFor(() => get("date")?.value === "2026-02-17", "Taipei holiday schedule");
    require(get("stream").querySelector("input:checked").value === "recycling", "handoff lost the material");
    require(get("service-note").textContent.includes("Lunar New Year suspension"), "missing official holiday exception");
    require(get("service-note").querySelector("a")?.href.startsWith("https://www.dep.gov.taipei/"), "missing exception source");
    require(displayed().length === 0, "holiday shows a regular pickup");
    const next = get("service-note").querySelector("[data-date]");
    require(next?.dataset.date === "2026-02-21", "next date skipped or ignored the material calendar");
    next.click();
    require(get("date").value === "2026-02-21" && displayed().length > 0, "next eligible day did not reveal departures");
    report.nextEligible = get("date").value;
    if (!get("stop-list-details").open) get("stop-list-details").querySelector("summary").click();
    const first = displayed()[0];
    const savedId = first.querySelector("[data-save]").dataset.save;
    const savedAddress = first.querySelector("strong").textContent;
    const savedPickup = first.querySelector("[data-track-pickup]").hash;
    const pickupAddress = new URLSearchParams(savedPickup.split("?")[1]).get("addr");
    first.querySelector("summary").click();
    first.querySelector("[data-save]").click();
    get("saved").click();
    require(total() === 1 && displayed()[0].querySelector("strong").textContent === savedAddress, "saved filter did not show just the saved stop");
    displayed()[0].querySelector("[data-route]").click();
    require(get("route-info").querySelectorAll("ol li").length >= 1, "missing ordered route stops");
    require(get("live-box").textContent.includes("Live positions unavailable") && get("live-box").querySelector("a").textContent.includes("Official tracker"), "Taipei schedules appeared as GPS");
    require(get("live-box").querySelector("a").href === "https://www.dep-trash-can.gov.taipei/tcr/", "Taipei must open the city’s public collection-route search");
    get("switch-mode").click();
    await waitFor(() => get("place-panel").querySelector("h2")?.textContent === "Timed household drop-offs", "timed facilities");
    require(displayed().length > 0 && !get("bin-kind"), "household drop-off view contains litter bins");

    const guide = await (await fetch("/data/guide.json")).json();
    const taipei = guide.areas.find(a => a.id === "taipei");
    const dropOffs = await (await fetch("/data/snapshots/" + taipei.facilities_source + ".json")).json();
    const facility = dropOffs.records[0];
    location.hash = "trucks?" + new URLSearchParams({area: "taipei", lang: "en", facility: facility.id, date: "2026-02-21"});
    await waitFor(() => get("places").querySelector(".pickup-preview h1")?.textContent === facility.addr, "shared timed drop-off");
    const preview = get("places").querySelector(".pickup-preview");
    require(preview.textContent.includes(facility.phone), "the shared drop-off lost its publisher contact");
    require(preview.querySelector("a[href^='https://www.google.com/maps/dir/']"), "the shared drop-off lost its directions");
    location.hash = "trucks?area=taipei&lang=en&facility=unlisted-dropoff";
    await waitFor(() => preview !== get("places").firstElementChild &&
        get("places").firstElementChild.textContent.includes("This drop-off is missing from the current directory."),
        "unknown timed drop-off");
    const schedule = await (await fetch("/data/snapshots/" + taipei.schedule_source + ".json")).json();
    const sharedRoute = schedule.records.find(row => row.id === savedId)?.route_id;
    require(sharedRoute, "the fixture stop has no stable route ID");
    location.hash = "trucks?" + new URLSearchParams({
        area: "taipei", lang: "en", line: sharedRoute, date: "2026-02-21", stream: "recycling",
    });
    await waitFor(() => get("stop-list-details")?.open && displayed().length > 0, "shared Taipei route");
    const routeAddresses = new Set(schedule.records.filter(row => row.route_id === sharedRoute).map(row => row.addr));
    require(displayed().every(row => routeAddresses.has(row.querySelector("strong").textContent)), "the shared route shows other routes");
    require(get("places").querySelector("[data-all-truck-routes]"), "the shared route has no way back to the city");
    report.sharedDirectoryLinks = true;
    const recorded = await (await fetch("/data/snapshots/" + taipei.bins_source + ".json")).json();
    location.hash = "bins?area=taipei&lang=en";
    await waitFor(() => get("bin-kind"), "both Taipei bin inventories");
    require(total() === recorded.records.length, "both inventories are missing records");
    for (const [kind, label] of [["city_bin", "City-managed litter bin"], ["venue_bin", "Venue-managed litter bin"]]) {
        change(get("bin-kind"), kind);
        const expected = recorded.records.filter(r => r.kind === kind).length;
        require(total() === expected && expected > 0, kind + " count differs from published inventory");
        require(displayed().every(row => row.textContent.includes(label)), kind + " filter leaked records");
        require(displayed()[0].querySelector('a[href^="https://www.google.com/maps/dir/"]'), "missing walking directions");
        report[kind === "city_bin" ? "cityBins" : "venueBins"] = expected;
    }
    location.hash = "trucks?area=taipei&lang=en&date=2026-02-21";
    await waitFor(() => get("saved"), "returned schedule");
    if (!get("stop-list-details").open) get("stop-list-details").querySelector("summary").click();
    get("saved").click();
    require(total() === 1 && displayed()[0].querySelector("[data-save]").dataset.save === savedId,
        "saved stop disappeared after navigating away");
    report.savedStop = savedId;

    change(get("district"), "中正區");
    const stopParams = new URLSearchParams(location.hash.split("?")[1]);
    require(stopParams.get("district") === "中正區" && stopParams.get("date") === "2026-02-21",
        "changing the stop district lost the timetable link");
    get("place-types").querySelector('a[href^="#bins?"]').click();
    await waitFor(() => get("bin-kind"), "selected district's public bins");
    require(get("district").value === "中正區", "public bins lost the selected stop district");
    change(get("district"), "");
    get("place-types").querySelector('a[href^="#clothing-bins?"]').click();
    await waitFor(() => get("listing")?.querySelector("[data-bin-id]"), "all districts' clothing bins");
    require(get("district").value === "" && new URLSearchParams(location.hash.split("?")[1]).get("district") === "",
        "clothing bins lost the explicit all-districts selection");

    location.hash = "trucks?area=new-taipei&lang=en&date=2026-02-21";
    await waitFor(() => get("area-place").textContent === "New Taipei City" && get("listing")?.querySelector("article"), "New Taipei schedule");
    require(![...get("live-box").querySelectorAll("[data-gps]")].length && get("live-box").querySelector("a[href^='https:']"),
        "blocked feed lacked its official fallback");
    report.newTaipeiScheduledStops = total();
    location.hash = "bins?area=kinmen&lang=en";
    await waitFor(() => get("place-panel")?.textContent.includes("bin inventory unverified"), "uncovered bin inventory");
    const kinmen = guide.areas.find(a => a.id === "kinmen");
    require(get("place-panel").querySelector("a").href === kinmen.tracker_url && !get("listing"), "wrong city's bin guidance");
    // The current-day truck list only shows visits still to come in Taiwan.
    const RealDate = Date;
    const kinmenMorning = RealDate.parse("2026-12-04T07:45:00+08:00");
    window.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [kinmenMorning])); }
        static now() { return kinmenMorning; }
    };
    try {
        location.hash = "trucks?area=kinmen&lang=en&district=&date=2026-12-04";
        await waitFor(() => get("listing")?.querySelector("article") && get("area-place").textContent === "Kinmen County", "Kinmen route timetable");
        require(displayed()[0].querySelector("[data-track-pickup]") && get("live-box").querySelector("a").href === kinmen.tracker_url,
            "Kinmen lost its timetable preview or official tracker");
    } finally {
        window.Date = RealDate;
    }
    location.hash = "guide?area=kinmen&lang=en&item=pet-bottle";
    await waitFor(() => !get("guide").hidden && get("answer")?.querySelector(".badge")?.textContent === "Recycling", "Kinmen PET ruling");
    require(get("answer").querySelector(".source-line a").hostname === "kepb.kinmen.gov.tw",
        "Kinmen bottle verdict lost its local evidence");
    report.partialSchedule = kinmen.id;
    location.hash = "guide?area=kinmen&lang=en&item=municipal-absent-in-kinmen";
    await waitFor(() => get("answer").querySelector("h2")?.textContent === "No matching item",
        "unavailable municipal item opens local alternatives");
    const localGuide = get("answer").querySelector('a[href^="https:"]');
    const localSearch = get("answer").querySelector('a[href^="#guide"]');
    require(localGuide?.href === (kinmen.item_lookup_url || kinmen.guide_url || kinmen.lookup_url || kinmen.authority_url || kinmen.tracker_url)
        && !new URLSearchParams(localSearch?.hash.split("?")[1]).has("item"), "unavailable item linked to the wrong guide");
    localSearch.click();
    await waitFor(() => !get("query").disabled && !get("answer").querySelector("h2"), "local search opens without the unavailable item");
    location.hash = "guide?area=unknown-area&lang=en";
    await waitFor(() => get("location-form")?.getClientRects().length, "unknown municipality opens the location picker");
    require(!get("answer").getClientRects().length, "invalid area displayed another city’s answer");

    await waitFor(() => navigator.serviceWorker.controller, "service worker to control the built guide");
    const sharedPage = document.createElement("iframe");
    sharedPage.src = "/?shared#guide?area=taipei&lang=en&item=pet-bottle";
    document.body.append(sharedPage);
    await waitFor(() => /Recycl(?:ing|able)/.test(sharedPage.contentDocument?.querySelector("#answer .badge")?.textContent || ""),
        "shared root link to open with the installed service worker");
    sharedPage.remove();
    const dataPage = document.createElement("iframe");
    dataPage.src = "/data/bulky/taipei.json";
    document.body.append(dataPage);
    await waitFor(() => dataPage.contentDocument?.body?.textContent.includes("taipei"), "direct navigation to a bundled dataset");
    require(!dataPage.contentDocument.querySelector("#home-page") &&
        dataPage.contentDocument.body.textContent.includes('"area"'), "dataset navigation returned the app shell");
    dataPage.remove();
    require((await fetch("/__go_offline", {method: "POST"})).ok, "could not disable origin");
    require((await fetch("/__uncached_probe")).status === 503, "origin is still serving assets");
    const frame = document.createElement("iframe");
    frame.src = "/index.html?offline-reload#guide?area=taipei&lang=zh-Hant-TW&date=2026-12-03";
    document.body.append(frame);
    const doc = () => frame.contentDocument;
    await waitFor(() => doc()?.getElementById("query") && !doc().getElementById("query").disabled,
        "cold page to reopen from offline service worker cache");
    const query = doc().getElementById("query");
    query.value = "寶特貧";
    query.dispatchEvent(new Event("input", {bubbles: true}));
    const hit = doc().querySelector("#matches [data-item=pet-bottle]");
    require(hit, "offline phonetic lookup lost the PET bottle");
    hit.click();
    await waitFor(() => doc().querySelector("#answer .badge")?.textContent === "資源回收", "offline municipal rule");
    require(doc().querySelector("#answer .item-pickup time")?.dateTime === "2026-12-03", "offline item collection date");
    report.offlineSearch = true;

    query.value = "zzqvxzzqvxzzqvx";
    query.dispatchEvent(new Event("input", {bubbles: true}));
    await waitFor(() => doc().querySelector("#sort-steps .sort-choices a"), "offline no-match choices");
    require(!doc().querySelector("#matches [data-item], #answer .badge"), "unknown query reused the previous item");
    const choices = guide.sorting_guides.taipei;
    const leaf = choices.find(choice => choice.guidance && !choices.some(other => other.parent === choice.id));
    require(leaf, "Taipei has no final sorting instruction");
    const path = [];
    for (let choice = leaf; choice; choice = choices.find(parent => parent.id === choice.parent)) path.unshift(choice);
    for (const choice of path) {
        const link = doc().querySelector('#sort-steps [data-sort-step="' + choice.id + '"]');
        require(link, "missing offline choice " + choice.id);
        link.click();
        await waitFor(() => doc().getElementById("sort-question")?.textContent === choice.label["zh-Hant-TW"], "offline choice " + choice.id);
    }
    require(doc().querySelector(".sort-guidance")?.textContent === leaf.guidance["zh-Hant-TW"], "wrong offline local guidance");
    require(doc().querySelector("#sort-steps details a")?.href === leaf.source_url, "offline guidance lost its source");
    report.offlineSortingGuide = true;
    frame.contentWindow.location.hash = "schedule?area=taipei&lang=zh-Hant-TW";
    await waitFor(() => doc().querySelector(".agenda-day"), "offline collection agenda");
    const later = [...doc().querySelectorAll(".agenda-day")].at(-1);
    require(later.querySelector(".agenda-status").textContent, "offline future date lacks a visible status");
    later.querySelector(".agenda-date").click();
    await waitFor(() => doc().getElementById("schedule-page").dataset.date === later.dataset.date, "offline date permalink");
    frame.contentWindow.location.hash = "bulky?area=hsinchu-city&lang=en";
    await waitFor(() => doc().querySelector('#bulky-methods a[href="tel:+88635388406;ext=9"]'),
        "offline Hsinchu City phone registration and extension");
    report.offlineBulkyContacts = true;
    frame.contentWindow.location.hash = savedPickup;
    await waitFor(() => doc().querySelector(".pickup-preview h1")?.textContent === pickupAddress, "offline scheduled pickup");
    require(doc().querySelector(".pickup-order [aria-current]")?.textContent.includes(pickupAddress),
        "offline preview lost the selected visit");
    report.offlinePickup = true;
    return report;
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
