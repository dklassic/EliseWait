// Use a real narrow browsing context so layout, Leaflet and popup controls share its viewport.
const require = (value, message) => { if (!value) throw new Error(message); };
async function waitFor(check, label) {
    const deadline = performance.now() + 10000;
    while (!check()) {
        if (performance.now() > deadline) throw Error("Timed out waiting for " + label);
        await new Promise(done => setTimeout(done, 10));
    }
}

async function audit() {
    const date = "2099-01-05"; // Monday, outside the historical exception fixture.
    const frame = document.createElement("iframe");
    frame.style.cssText = "display:block;border:0;width:390px;height:844px";
    frame.src = "/index.html#trucks?area=taipei&lang=en&date=" + date;
    document.body.prepend(frame);
    const doc = () => frame.contentDocument;
    const get = id => doc()?.getElementById(id);
    await waitFor(() => get("listing")?.querySelector("article") && get("place-map"), "mobile truck map and schedule");
    const viewport = frame.contentWindow;
    require(viewport.innerWidth === 390 && doc().documentElement.scrollWidth <= viewport.innerWidth + 1, "Mobile layout scrolls horizontally");
    const map = get("place-map");
    const bounds = map.getBoundingClientRect();
    require(bounds.height >= 200 && bounds.width > 0 && bounds.top < viewport.innerHeight - 150,
        "Mobile truck map is missing from the opening viewport");
    const details = get("stop-list-details");
    require(details && !details.open && bounds.bottom <= details.getBoundingClientRect().top + 1,
        "Schedule list is expanded or sits above the mobile map");
    const membership = () => map.querySelectorAll("[data-stop-id]").length +
        [...map.querySelectorAll('[data-cluster-kind="stop"]')].reduce((n, c) => n + Number(c.dataset.count), 0);
    await waitFor(() => membership() > get("listing").querySelectorAll("article").length, "scheduled markers beyond the first page");
    const availableStops = membership();
    const guide = await (await fetch("/data/guide.json")).json();
    const source = guide.areas.find(a => a.id === "taipei").schedule_source;
    const {records} = await (await fetch("/data/snapshots/" + source + ".json")).json();
    const addressCounts = new Map();
    for (const row of records) addressCounts.set(row.addr, (addressCounts.get(row.addr) || 0) + 1);
    const firstPage = new Set([...get("listing").querySelectorAll("[data-save]")].map(b => b.dataset.save));
    const target = records.find(row => !firstPage.has(row.id) && row.addr && addressCounts.get(row.addr) === 1 &&
        Number.isFinite(row.lat) && Number.isFinite(row.lon) && !records.some(other => other.id !== row.id && other.addr.includes(row.addr)));
    require(target, "Snapshot needs one independently searchable stop outside the first page");
    const search = get("place-query");
    search.value = target.addr;
    search.dispatchEvent(new viewport.Event("input", {bubbles: true}));
    const marker = () => [...map.querySelectorAll("[data-stop-id]")].find(node => node.dataset.stopId === target.id);
    const popup = () => map.querySelector(".leaflet-popup-content");
    async function popupAction(action) {
        if (!popup()?.querySelector(action)) {
            await waitFor(marker, "individual marker for " + target.id);
            marker().dispatchEvent(new viewport.MouseEvent("click", {bubbles: true}));
        }
        await waitFor(() => popup()?.querySelector(action), "stop popup action " + action);
        require(popup().textContent.includes(target.addr), "Popup belongs to a different stop");
        const preview = popup().querySelector("[data-track-pickup]");
        require(preview && new URLSearchParams(preview.hash.split("?")[1]).get("stop") === target.id,
            "Popup did not link the selected visit");
        popup().querySelector(action).click();
    }
    await popupAction("[data-save]");
    const stored = key => JSON.parse(viewport.localStorage.getItem("tw-guide-" + key) || "{}");
    await waitFor(() => stored("stops")["taipei|" + target.id], "save from a marker");
    await popupAction("[data-remind]");
    await waitFor(() => Object.values(stored("reminders")).some(r => r.stop === target.id && r.date === date && r.spot === target.addr),
        "reminder from a marker");
    await popupAction("[data-route]");
    await waitFor(() => get("route-info").querySelector("ol li") && get("route-info").textContent.includes(target.addr),
        "ordered stop sequence from the map");
    const testedWidth = viewport.innerWidth;
    frame.style.width = "320px";
    for (const lang of ["en", "zh-Hant-TW"]) {
        if (doc().documentElement.lang !== lang) get("language").click();
        await waitFor(() => viewport.innerWidth === 320 && doc().documentElement.lang === lang, "narrow finder in " + lang);
        const choices = [...get("place-types").querySelectorAll("a")];
        const first = choices[0].getBoundingClientRect();
        require(choices.length === 4 && choices[1].id === "switch-mode" && choices.every((choice, index) => {
            const rect = choice.getBoundingClientRect();
            const adjacent = choices[index - index % 2].getBoundingClientRect();
            const caption = choice.querySelector("small").getBoundingClientRect();
            return rect.top === adjacent.top && (index < 2 || rect.top >= first.bottom) && rect.left >= 0 && rect.right <= viewport.innerWidth &&
                rect.width >= 44 && rect.height >= 44 && choice.scrollWidth <= choice.clientWidth + 1 &&
                caption.height > 0 && caption.bottom <= rect.bottom && caption.left >= rect.left && caption.right <= rect.right;
        }), "Place names and purposes must fit together at 320px in " + lang);
    }
    return {width: testedWidth, mappedStops: availableStops, selectedStop: target.id};
}

try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
