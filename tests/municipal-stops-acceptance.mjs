const get = id => document.getElementById(id);
function require(value, message) {
    if (!value) throw new Error(message);
}
async function waitFor(check, label) {
    const until = Date.now() + 8000;
    while (!check()) {
        if (Date.now() > until) throw new Error(`Could not find ${label} at ${location.hash}`);
        await new Promise(done => setTimeout(done, 20));
    }
}
function input(id, value) {
    const element = get(id);
    if (id === "stream") {
        element.querySelector(`input[value="${value}"]`).click();
        return;
    }
    element.value = value;
    element.dispatchEvent(new Event(id === "place-query" ? "input" : "change", {bubbles: true}));
}
const row = id => get("listing").querySelector(`[data-save="${CSS.escape(id)}"]`)?.closest("article");
const total = () => Number(get("stop-count").textContent.replaceAll(",", ""));
const july = day => `2026-07-${String(day + 5).padStart(2, "0")}`;

async function stops(area, guide) {
    const publisher = guide.areas.find(entry => entry.id === area);
    require(publisher?.schedule_source, `${area} lacks a published snapshot`);
    const response = await fetch(`/data/snapshots/${publisher.schedule_source}.json`);
    require(response.ok, `Cannot read bundled ${area} stops`);
    const snapshot = await response.json();
    await waitFor(() => get("area-place")?.textContent === publisher.name_en && get("listing")
        && [...get("place-panel").querySelectorAll(".source-line a")].some(a => a.href === snapshot.catalog),
    area + " stop timetable");
    get("stop-list-details").open = true;
    return snapshot.records;
}

async function audit() {
    const guide = await (await fetch("/data/guide.json")).json();
    const report = {};
    const tainan = await stops("tainan", guide);
    const annan = tainan.find(r => r.id === "安南區-135-11");
    require(annan?.addr === "北安路四段655號", "Missing Annan route 135 stop 11");
    require(!Object.hasOwn(annan.days, "food"), "Tainan file assigns unpublished food days");
    input("place-query", annan.addr);
    input("stream", "recycling");
    report.annanRecycling = [];
    for (let day = 1; day <= 7; day++) {
        input("date", july(day));
        if (row(annan.id)) report.annanRecycling.push(day);
    }
    input("date", july(4));
    const evidence = row(annan.id)?.querySelector('a[href*="5994213b"]');
    require(evidence?.href.endsWith("#page=38"), "Annan Thursday lacks the official correction");
    input("date", "2026-03-05");
    require(!row(annan.id), "The March 12 correction changed an earlier Thursday");
    input("date", july(4));
    input("stream", "food");
    require(!row(annan.id) && get("service-note").textContent.includes("does not publish"), "Tainan shows a dated food pickup without stop-level evidence");

    location.hash = "trucks?area=yilan&lang=en&date=" + july(5);
    const yilan = await stops("yilan", guide);
    get("all-stop-dates").click();
    require(total() === yilan.length, "Yilan's undated inventory dropped published visits");
    report.yilanVisits = total();
    get("all-stop-dates").click();
    const friday = yilan.find(r => r.addr === "三星路四段416號鎮安宮" && r.route === "三星區(周五)");
    require(friday?.service_days.join(",") === "5" && !friday.days, "Sanxing Friday visit lost its source-day semantics");
    input("place-query", friday.addr);
    require(row(friday.id), "All streams failed to show Sanxing's Friday visit");
    input("date", july(4));
    require(!row(friday.id), "Sanxing's Friday-only run appeared on Thursday");
    input("date", july(5));
    for (const stream of ["general", "food", "recycling"]) {
        input("stream", stream);
        require(!row(friday.id), `Yilan assigned ${stream} to a visit with unspecified materials`);
    }
    const recycle = yilan.find(r => r.addr === "宜蘭橋迴轉" && r.time === "20:08" && r.route.includes("資源回收車"));
    require(recycle?.days.recycling.includes(5), "Missing explicit Yilan recycling-vehicle visit");
    input("place-query", recycle.addr);
    require(row(recycle.id), "Friday recycling filter lost the Yilan Bridge truck");
    input("stream", "food");
    require(!row(recycle.id), "Yilan Bridge recycling truck incorrectly acquired food collection");
    const disputed = yilan.find(r => r.addr === "大德路二段138號" && r.route === "尚富區(周二)");
    require(disputed?.service_days.join(",") === "2", "Disputed Saturday was retained on the Sanxing Tuesday route");
    input("place-query", disputed.addr);
    input("stream", "");
    input("date", july(2));
    require(row(disputed.id)?.textContent.includes("Confirm with the cleaning team"),
        "Known Sanxing Tuesday visit lost the publisher weekday conflict notice");
    input("date", july(6));
    require(!row(disputed.id), "A disputed Saturday generated a dated stop");

    location.hash = "trucks?area=keelung&lang=en&date=" + july(2);
    const keelung = await stops("keelung", guide);
    const known = keelung.find(r => r.id === "65f15b315e1fc1c5020f61be");
    const blank = keelung.find(r => r.id === "65f15b315e1fc1c5020f620e");
    require(known?.days.recycling.join(",") === "2,4,6" && blank && !blank.days,
        "The Keelung feed lost its distinction between recycling weekdays and blank flags");
    report.keelungStops = keelung.length;
    report.keelungBlankDays = keelung.filter(r => !r.days?.recycling).length;
    input("place-query", known.addr);
    input("stream", "recycling");
    require(row(known.id), "Published Nuannuan Tuesday recycling not visible");
    input("date", july(5));
    require(!row(known.id), "Nuannuan Tuesday/Thursday/Saturday recycling shown on Friday");
    input("stream", "");
    input("place-query", blank.addr);
    require(!row(blank.id), "A blank Keelung weekday created a dated pickup");
    get("all-stop-dates").click();
    require(get("date").disabled && get("all-stop-dates").getAttribute("aria-pressed") === "true",
        "Undated mode left the date filter active");
    require(row(blank.id)?.textContent.includes("19:48") && !row(blank.id).querySelector("[data-remind]"),
        "Undated Keelung stop lacks its published time or offers a dated reminder");
    const marker = () => get("place-map").querySelector(`[data-stop-id="${blank.id}"]`);
    await waitFor(marker, "the undated Keelung stop marker");
    marker().click();
    await waitFor(() => document.querySelector(".leaflet-popup [data-save]"), "the undated stop popup");
    require(!document.querySelector(".leaflet-popup [data-remind]"), "Undated map popup lets users set a dated reminder");
    input("place-query", "");
    require(total() === keelung.length, "Keelung undated browsing omitted part of the stop inventory");
    input("stream", "recycling");
    require(total() === keelung.length - report.keelungBlankDays, "Undated recycling filter counted blank weekdays");
    input("stream", "food");
    require(total() === 0 && get("service-note").textContent.includes("does not publish"), "Keelung suggests food service it cannot verify");
    return report;
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: String(error.stack || error)})});
}
