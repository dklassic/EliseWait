const get = id => document.getElementById(id);
const visible = el => !!el?.getClientRects().length;
const check = (value, message) => { if (!value) throw Error(message); };
const current = () => new URLSearchParams(location.hash.split("?")[1]);
const locationLink = (lookup = get) => new URLSearchParams(lookup("area")?.hash.split("?")[1]);
async function until(predicate, description) {
    const stop = performance.now() + 8000;
    while (!predicate()) {
        if (performance.now() > stop) throw Error("Waiting for " + description + " at " + location.hash +
            " (" + (get("location-status")?.textContent || "") + ")");
        await new Promise(done => setTimeout(done, 20));
    }
}
function choose(id, value, lookup = get) {
    const input = lookup(id);
    input.value = value;
    input.dispatchEvent(new Event("change", {bubbles: true}));
}
const fixes = [];
Object.defineProperty(navigator, "geolocation", {configurable: true, value: {
    getCurrentPosition(success, failure) { fixes.push({success, failure}); }
}});
async function requestFix() {
    const next = fixes.length + 1;
    get("location-locate").click();
    await until(() => fixes.length === next, "explicit position request");
    return fixes.at(-1);
}
const point = (latitude, longitude) => ({coords: {latitude, longitude, accuracy: 5}, timestamp: Date.now()});

async function audit() {
    await until(() => visible(get("location-form")), "municipality picker on an area-less item link");
    check(fixes.length === 0 && !current().get("area"), "opening the picker requested a position or assigned a city");
    check(!visible(get("answer")) && !get("location-area").value, "picker silently selected a municipality");
    const cities = get("location-area").options.length - 1;
    check(cities === 22, "incomplete municipality list");
    check(get("location-confirm").disabled || !get("location-form").checkValidity(), "empty municipality could be submitted");

    get("language").click();
    await until(() => document.documentElement.lang === "zh-Hant-TW" && visible(get("location-form")), "Chinese picker");
    check(/[\u3400-\u9fff]/.test(get("location-locate").textContent), "Chinese location button missing");
    get("language").click();
    await until(() => document.documentElement.lang === "en" && visible(get("location-form")), "English picker");
    check(/location|position/i.test(get("location-locate").textContent), "English location button missing");

    const denied = await requestFix();
    denied.failure({code: 1, message: "denied"});
    await until(() => /denied|allow|permission|blocked/i.test(get("location-status").textContent), "permission feedback");
    check(!get("location-area").value, "permission denial fabricated a city");

    const outside = await requestFix();
    outside.success(point(35.6812, 139.7671));
    await until(() => /outside|Taiwan|find|locate|identify|match|determine/i.test(get("location-status").textContent) &&
        !get("location-locate").disabled, "out-of-region feedback");
    check(!get("location-area").value, "a position outside Taiwan selected a city");

    const located = await requestFix();
    located.success(point(25.033964, 121.564472));
    await until(() => get("location-area").value === "taipei" && get("location-district").value === "信義區",
        "Taipei 101 in Xinyi District");
    check(visible(get("location-form")) && !current().has("area"), "position selected a service without confirmation");
    const detectedDistrict = get("location-district").value;

    const late = await requestFix();
    choose("location-area", "taoyuan");
    await until(() => get("location-district").querySelector('option[value="復興區"]'), "Taoyuan districts");
    choose("location-district", "復興區");
    late.success(point(25.033964, 121.564472));
    await new Promise(done => setTimeout(done, 50));
    check(get("location-area").value === "taoyuan" && get("location-district").value === "復興區",
        "a late position overwrote a manual selection");
    get("location-confirm").click();
    await until(() => visible(get("answer")) && get("answer").querySelector("h2")?.textContent === "PET bottle", "intended item detail");
    check(current().get("area") === "taoyuan" && current().get("district") === "復興區" &&
        current().get("query") === "PET" && current().get("item") === "pet-bottle", "confirming discarded the incoming link");
    check(get("area") instanceof HTMLAnchorElement && get("area-place").textContent === "Fuxing District" &&
        get("area-city").textContent === "Taoyuan City", "top bar lost the confirmed district");
    const accessiblePlace = get("area").getAttribute("aria-label") || get("area").textContent;
    check(accessiblePlace.includes("Fuxing District") && accessiblePlace.includes("Taoyuan City"),
        "the location link needs an accessible name for the current place");
    check(locationLink().get("location") === "choose" && locationLink().get("area") === "taoyuan" &&
        locationLink().get("district") === "復興區", "location settings link lost the selected region");
    check(!location.href.includes("25.033964") && !Object.values(localStorage).some(value =>
        value.includes("25.033964") || value.includes("121.564472")), "raw coordinates were persisted");

    const frame = document.createElement("iframe");
    frame.src = "/index.html";
    document.body.append(frame);
    const inside = id => frame.contentDocument?.getElementById(id);
    await until(() => visible(inside("home-today")) && inside("area-place")?.textContent === "Fuxing District", "return visit with saved district");
    check(!visible(inside("location-form")) && locationLink(inside).get("area") === "taoyuan", "return visit lost its municipality");
    frame.contentWindow.location.hash = "#home?area=taoyuan&district=&lang=en";
    await until(() => inside("area-place")?.textContent === "Taoyuan City", "explicit all-districts link");
    frame.contentDocument.querySelector('#navigation a[href^="#schedule"]').click();
    await until(() => visible(inside("schedule-page")), "citywide agenda");
    check(inside("schedule-district").value === "", "navigation restored a district excluded by the shared link");
    inside("credit-link").click();
    await until(() => visible(inside("credits")), "sources for citywide agenda");
    check(inside("area-place").textContent === "Taoyuan City", "source navigation lost citywide scope");
    frame.contentWindow.location.hash = "#schedule?area=new-taipei&district=" + encodeURIComponent("板橋區") + "&lang=zh-Hant-TW";
    await until(() => visible(inside("schedule-page")) && inside("schedule-district")?.value === "板橋區", "explicit deep link");
    check(locationLink(inside).get("area") === "new-taipei" && inside("area-place").textContent === "板橋區" &&
        inside("area-city").textContent === "新北市", "saved location displaced the explicit city or district");
    frame.contentWindow.location.hash = "#home?lang=en";
    await until(() => visible(inside("home-today")) && inside("area-place")?.textContent === "Fuxing District", "original preference after shared link");

    get("area").click();
    await until(() => visible(get("location-form")) && get("location-area").value === "taoyuan", "change location from item detail");
    choose("location-area", "taipei");
    get("location-cancel").click();
    await until(() => visible(get("answer")) && !visible(get("location-form")), "cancel a location change");
    check(locationLink().get("area") === "taoyuan" && current().get("item") === "pet-bottle", "cancel replaced the current item or municipality");

    // A previous release wrote Taipei even on an unselected first visit.
    localStorage.removeItem("tw-guide-area-confirmed");
    localStorage.setItem("tw-guide-area", JSON.stringify("taipei"));
    localStorage.removeItem("tw-guide-home-district-taipei");
    frame.src = "/index.html?legacy-default#home?lang=en";
    await until(() => frame.contentWindow.location.search === "?legacy-default" && visible(inside("home-today")) &&
        locationLink(inside).get("area") === "taipei", "dashboard with legacy Taipei default");
    localStorage.removeItem("tw-guide-area");
    frame.src = "/index.html?first-visit";
    await until(() => frame.contentWindow.location.search === "?first-visit" && visible(inside("home-today")) &&
        locationLink(inside).get("area") === "taipei", "dashboard without a saved location");
    check(!visible(inside("location-form")) && !localStorage.getItem("tw-guide-area"), "preview persisted a location or opened the picker");
    check(inside("area-place").textContent === "Taipei City" && inside("area-city").textContent === "",
        "the city should appear once when there is no district");
    inside("area").focus();
    inside("area").click();
    await until(() => visible(inside("location-form")) && !visible(inside("home-page")), "dedicated location settings");
    inside("location-cancel").click();
    await until(() => visible(inside("home-today")) && frame.contentDocument.activeElement === inside("area"),
        "returning to the dashboard and location link after canceling");
    inside("area").click();
    await until(() => visible(inside("location-form")), "reopened dashboard location picker");
    choose("location-area", "taoyuan", inside);
    await until(() => inside("location-district").querySelector('option[value="復興區"]'), "dashboard picker districts");
    choose("location-district", "復興區", inside);
    inside("location-confirm").click();
    await until(() => !visible(inside("location-form")) && inside("area-place").textContent === "Fuxing District" &&
        locationLink(inside).get("area") === "taoyuan" && visible(inside("home-today")), "updated dashboard location");
    frame.src = "/index.html?after-confirm";
    await until(() => frame.contentWindow.location.search === "?after-confirm" && visible(inside("home-today")) &&
        inside("area-place").textContent === "Fuxing District" && locationLink(inside).get("area") === "taoyuan", "saved dashboard location on reload");
    localStorage.removeItem("tw-guide-area-confirmed");
    localStorage.setItem("tw-guide-area", JSON.stringify("taoyuan"));
    frame.src = "/index.html?legacy-selection#home?lang=en";
    await until(() => visible(inside("home-today")) && inside("area-place")?.textContent === "Fuxing District", "deliberate legacy city selection");
    for (const override of [null, "", "復興區"]) {
        localStorage.removeItem("tw-guide-area");
        localStorage.removeItem("tw-guide-area-confirmed");
        frame.src = "/index.html?partial=" + encodeURIComponent(String(override)) +
            "#schedule?district=" + encodeURIComponent("八德區") + "&lang=en";
        await until(() => visible(inside("location-form")) && !inside("location-area").value, "partial district link");
        choose("location-area", "taoyuan", inside);
        await until(() => inside("location-district").value === "八德區", "compatible district from the link");
        if (override !== null) choose("location-district", override, inside);
        inside("location-confirm").click();
        const expected = override ?? "八德區";
        await until(() => visible(inside("schedule-page")) && inside("schedule-district")?.value === expected,
            "district after confirming a partial link");
        const params = new URLSearchParams(frame.contentWindow.location.hash.split("?")[1]);
        check(params.get("area") === "taoyuan" && (params.get("district") || "") === expected, "wrong district permalink");
        const expectedPlace = expected === "八德區" ? "Bade District" : expected ? "Fuxing District" : "Taoyuan City";
        check(inside("area-place").textContent === expectedPlace, "top bar does not match the confirmed location");
    }
    return {cities, detectedDistrict};
}
try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
