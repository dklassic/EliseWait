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
async function checkUnlistedItem() {
    await waitFor(() => get("query") && !get("query").disabled, "search ready");
    const data = await (await fetch("/data/guide.json")).json();
    const query = "unlisted household object";
    const panel = get("sort-steps");
    const params = () => new URLSearchParams(location.hash.split("?")[1]);
    for (const [i, area] of data.areas.entries()) {
        const lang = i % 2 ? "en" : "zh-Hant-TW";
        location.hash = "guide?" + new URLSearchParams({area: area.id, query, lang});
        const city = lang === "en" ? area.name_en : area.name_zh;
        await waitFor(() => get("area-place").textContent === city && panel.querySelector(".sort-choices a")
            && get("query").value === query, "unknown item in " + area.id);
        const choices = data.sorting_guides[area.id];
        const roots = choices.filter(choice => !choice.parent);
        require(ids().length === 0 && !get("answer").textContent, "unknown item was classified automatically");
        require([...panel.querySelectorAll(".sort-choices a")].map(a => a.textContent).join("|")
            === roots.map(choice => choice.label[lang]).join("|"), "incorrect local sorting choices for " + area.id);
        if (!["taipei", "new-taipei", "yunlin", "kinmen", "lienchiang"].includes(area.id)) continue;
        let choice = roots.find(root => choices.some(child => child.parent === root.id)) || roots[0];
        while (choice) {
            const link = panel.querySelector(`a[data-sort-step="${choice.id}"]`);
            require(link && !link.closest("details"), "choice unavailable for " + choice.id);
            link.click();
            await waitFor(() => params().get("step") === choice.id && get("sort-question")?.textContent === choice.label[lang],
                "choosing " + choice.id + " in " + area.id);
            const children = choices.filter(c => c.parent === choice.id);
            if (!children.length) {
                require(panel.querySelector(".sort-guidance")?.textContent === choice.guidance[lang]
                    && panel.querySelector("details a")?.href === new URL(choice.source_url).href
                    && panel.querySelector('[data-source-date="app_checked"] time')
                    && params().get("query") === query, "missing local instruction, evidence or query");
                get("language").click();
                const other = lang === "en" ? "zh-Hant-TW" : "en";
                await waitFor(() => panel.querySelector(".sort-guidance")?.textContent === choice.guidance[other]
                    && document.documentElement.lang === other, "translated step for " + area.id);
                const back = panel.querySelector(".sort-back");
                require(new URLSearchParams(back.hash.split("?")[1]).get("step") === (choice.parent || "start"),
                    "back didn't keep the parent choice");
                break;
            }
            choice = children[0];
        }
    }

    // A different municipality must begin a fresh decision even when both use the same IDs.
    get("area").click();
    await waitFor(() => get("location-area"), "city picker");
    get("location-area").value = "new-taipei";
    get("location-area").dispatchEvent(new Event("change", {bubbles: true}));
    get("location-confirm").click();
    await waitFor(() => params().get("area") === "new-taipei" && !params().has("step") && !panel.querySelector(".sort-guidance"), "reset municipal decision");
    const help = panel.querySelector(".sort-help");
    help.querySelector("summary").click();
    require(help.open && help.querySelector('a[href="tel:0800085717"]')
        && help.querySelector("a").href === data.areas.find(area => area.id === "new-taipei").guide_url, "unresolved item lacks local help");

    // The same raw ingredient has different municipal outcomes.
    for (const [area, district, step, expected] of [
        ["taipei", "松山區", "food-scraps", /food-waste bucket/i],
        ["new-taipei", "板橋區", "food-excluded", /designated garbage bag/i],
    ]) {
        location.hash = "guide?" + new URLSearchParams({area, step, query, district, date: "2026-12-04", lang: "en"});
        await waitFor(() => expected.test(panel.querySelector(".sort-guidance")?.textContent || ""), "raw meat in " + area);
        const destination = panel.querySelector('a[href^="#trucks"]');
        require(destination && new URLSearchParams(destination.hash.split("?")[1]).get("area") === area,
            "wrong municipal handoff for " + area);
        const stopParams = new URLSearchParams(destination.hash.split("?")[1]);
        require(stopParams.get("district") === district && stopParams.get("date") === "2026-12-04", "stop filters lost");
    }
    location.hash = "guide?" + new URLSearchParams({area: "changhua", step: "bulky", query, district: "員林市", lang: "en"});
    await waitFor(() => panel.querySelector('a[href^="#bulky"]'), "township furniture booking");
    const booking = panel.querySelector('a[href^="#bulky"]');
    require(new URLSearchParams(booking.hash.split("?")[1]).get("district") === "彰化市", "booking opened outside the chosen township");

    location.hash = "guide?" + new URLSearchParams({area: "new-taipei", query, lang: "en"});
    await waitFor(() => get("area-place").textContent === "New Taipei City" && panel.querySelector(".sort-choices a"), "New Taipei guide");
    input("寶特貧");
    require(ids().includes("pet-bottle") && panel.querySelector(".sort-choices a"), "fuzzy suggestion lost the alternative guide");
    input("PET bottle");
    if (getComputedStyle(get("guide")).display === "grid") {
        const choices = () => panel.querySelector(".sort-choices a");
        require(ids()[0] === "pet-bottle" && choices(), "exact match should sit beside alternate guide");
        const choice = choices().dataset.sortStep;
        choices().click();
        await waitFor(() => params().get("step") === choice && panel.querySelector(".sort-back"), "alternate decision");
        require(ids()[0] === "pet-bottle", "wide decision lost search results");
        history.back();
        await waitFor(() => !params().has("step") && choices() && ids()[0] === "pet-bottle", "return to results");
        input("");
        require(choices() && !panel.querySelector(".sort-back") && get("browse-tag"), "empty lookup did not reset both panes");
        return true;
    }
    require(!panel.textContent && get("matches").querySelector('[data-sort-step="start"]'), "exact lookup or alternate guide missing");
    get("matches").querySelector('[data-sort-step="start"]').click();
    await waitFor(() => panel.querySelector(".sort-choices a"), "none of the matches fit");
    history.back();
    await waitFor(() => !panel.textContent && ids()[0] === "pet-bottle", "browser back to original results");
    input("");
    require(!panel.textContent && get("browse").querySelector('[data-sort-step="start"]'), "empty search retained the previous decision");
}

try {
    const split = Boolean(await checkUnlistedItem());
    await fetch("/__result", {method: "POST", body: JSON.stringify({passed: true, split})});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
