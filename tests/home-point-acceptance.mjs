const NativeDate = Date;
let instant = NativeDate.parse("2026-12-08T00:15:00+08:00");
window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
};

const nativeTimeout = window.setTimeout.bind(window);
const minuteTicks = [];
window.setTimeout = (callback, delay, ...args) => {
    const id = nativeTimeout(callback, delay, ...args);
    if (delay === 60000) minuteTicks.push(() => {
        clearTimeout(id);
        callback(...args);
    });
    return id;
};

const nativeFetch = window.fetch.bind(window);
window.fetch = async (resource, options) => {
    const url = new URL(resource instanceof Request ? resource.url : resource, location.href);
    if (url.hostname !== "photon.komoot.io") return nativeFetch(resource, options);
    if (!url.searchParams.get("q")?.includes("圖書館")) return new Response(null, {status: 503});
    const library = (name, lat, lon) => ({
        type: "Feature",
        geometry: {type: "Point", coordinates: [lon, lat]},
        properties: {name, city: "桃園市", district: "桃園區", countrycode: "TW"},
    });
    return Response.json({type: "FeatureCollection", features: [
        library("桃園市立圖書館總館", 25.0167, 121.2999),
        library("桃園市立圖書館桃園分館", 24.9958, 121.3107),
    ]});
};

let gpsRequests = 0;
Object.defineProperty(navigator, "geolocation", {configurable: true, value: {
    getCurrentPosition(success, failure) { gpsRequests++; if (gpsRequests === 1) failure({code: 1}); else success({coords: {latitude:25.034964, longitude:121.564472}}); }
}});
const get = id => document.getElementById(id);
const visible = el => Boolean(el?.getClientRects().length);
const stored = () => JSON.parse(localStorage.getItem("tw-guide-home-point"));
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(predicate, label) {
    const deadline = performance.now() + 6000;
    while (!predicate()) {
        if (performance.now() > deadline) throw Error("Waiting for " + label + " on " + location.hash + " (" +
            (get("home-point-status")?.textContent || get("home-nearby-results")?.textContent || "") + ")");
        await new Promise(resolve => setTimeout(resolve, 16));
    }
}
async function openEditor() {
    await until(() => visible(get("home-point-open")), "the household-location control");
    get("home-point-open").click();
    await until(() => visible(get("home-point-address")) && visible(get("home-point-form")), "the home-point editor");
    check(visible(get("home-point-gps")) && !get("home-point-manual").open && !get("home-point-input").checkVisibility(),
        "GPS and search should be visible before disclosing manual coordinates");
}
function input(value) {
    if (!get("home-point-manual").open) get("home-point-manual").querySelector("summary").click();
    const el = get("home-point-input");
    el.focus();
    el.value = value;
    el.dispatchEvent(new Event("input", {bubbles: true}));
    el.dispatchEvent(new Event("change", {bubbles: true}));
}
function searchAddress(query) {
    const address = get("home-point-address");
    check(visible(address) && address.labels.length, "expected a visible, labeled location search field");
    const search = get("home-point-search");
    check(address.form && search.type === "submit" && search.form === address.form && address.form !== get("home-point-save").form,
        "submitting a location search should use a separate form from saving the home");
    address.value = query;
    address.dispatchEvent(new Event("input", {bubbles: true}));
    address.form.requestSubmit(search);
}
async function save() {
    await until(() => !get("home-point-save").disabled, "an enabled save button");
    get("home-point-save").click();
    await until(() => !visible(get("home-point-form")), "the saved home point");
}
const result = status => get("home-nearby-results")?.dataset.nearbyStatus === status;
function select(id, value) {
    const control = get(id);
    control.value = String(value);
    control.dispatchEvent(new Event("input", {bubbles: true}));
    control.dispatchEvent(new Event("change", {bubbles: true}));
}
async function checkFullList() {
    const distance = get("nearby-distance"), sort = get("nearby-sort"), showPast = get("nearby-show-past");
    check(distance instanceof HTMLSelectElement && distance.value === "200", "expected the radius to cover the entire preview");
    const firstPage = readVisits(200);
    check(["latest", "inside-default", "z-nearer-at-nine", "a-farther-at-nine"].every(id => firstPage.includes(id)),
        "opening the timetable lost a preview stop");
    select("nearby-distance", 100);
    check([...distance.options].map(option => option.text).join(",") === "50,100,200,400,800,Unlimited", "unexpected distance options");
    check(sort?.value === "time" && showPast?.checked && sort.labels.length && showPast.labels.length,
        "expected labeled controls with all pickups shown in timetable order");
    check(readVisits(100).join(",") === "still-open,previous-night,inside-default,latest", "wrong default timetable");

    select("nearby-distance", Infinity);
    const more = () => get("home-nearby-results").querySelector("[data-more]");
    check(readVisits(Infinity).length === 50 && more(), "expected a first page of 50 pickups");
    more().click();
    const all = readVisits(Infinity);
    check(all.includes("remote-past-49") && all.includes("latest"), "paging missed matching pickups");
    window.dispatchEvent(new StorageEvent("storage", {key: "tw-guide-stops"}));
    await until(() => result("ready"), "the full timetable to refresh its saved stops");
    check(readVisits(Infinity).length === all.length && !more(), "refreshing saved stops should preserve expanded pages");

    select("nearby-sort", "distance");
    const nearest = readVisits(Infinity);
    check(nearest.length === 50 && nearest.slice(0, 6).join(",") === "latest,still-open,previous-night,inside-default,z-nearer-at-nine,a-farther-at-nine",
        "distance sort should use the full list and the unrounded distances from home");
    get("nearby-show-past").click();
    check(readVisits(Infinity).join(",") === "latest,inside-default,z-nearer-at-nine,a-farther-at-nine,past-radius,overnight-window,current-minute" && !more(),
        "hiding past pickups should include the current pickup minute and any open window in distance order");
    select("nearby-distance", 50);
    check(readVisits(50).join(",") === "latest", "the radius and time filter should apply together");
    select("nearby-distance", Infinity);
    select("nearby-sort", "time");
    check(readVisits(Infinity).join(",") === "overnight-window,current-minute,past-radius,inside-default,z-nearer-at-nine,a-farther-at-nine,latest",
        "switching back to time order should keep the time filter");

    instant += 60000;
    for (const tick of minuteTicks.splice(0)) tick();
    await until(() => !readVisits(Infinity).includes("current-minute"), "expired pickups to clear at the minute boundary");
    check(!readVisits(Infinity).includes("overnight-window"), "expired collection window stayed visible");
    get("nearby-show-past").click();
    select("nearby-distance", 50);
    return {all, filtered: readVisits(50)};
}
function readVisits(metres) {
    return [...get("home-nearby-results").querySelectorAll("li[data-stop-id]")].map(row => {
        check(row.textContent.includes(row.dataset.time) && row.textContent.includes("測試街 " + row.dataset.stopId),
            "a pickup is missing its time or address");
        check(Number(row.dataset.distance) <= metres, "pickup beyond the selected radius");
        return row.dataset.stopId;
    });
}
function assertPrivate() {
    check(!/25\.033|121\.564|latitude=|longitude=|[?&]lat=|[?&]lon=/.test(location.href), "home point leaked into the current URL");
    for (const link of document.querySelectorAll("a[href]")) {
        if (link.origin === location.origin) check(!/25\.033|121\.564/.test(link.href), "home point embedded in an app link");
    }
}
async function audit() {
    await openEditor();
    check(get("home-point-input").labels?.length && !stored(), "coordinate input needs a label and explicit saving");
    check(gpsRequests === 0, "merely opening the editor requested a device fix");
    await until(() => visible(get("home-point-unavailable")) && !visible(get("home-point-map")), "offline map fallback");
    get("home-point-save").click();
    check(get("home-point-manual").open && document.activeElement === get("home-point-input") &&
        get("home-point-input").getAttribute("aria-invalid") === "true", "missing coordinates need a focused correction");
    get("home-point-manual").querySelector("summary").click();
    get("home-point-gps").click();
    await until(() => gpsRequests === 1 && /denied/i.test(get("home-point-status").textContent), "GPS denial with manual input available");
    searchAddress("測試街 lat");
    await until(() => get("home-point-results")?.querySelector("button"), "a local stop matching a partial address while offline");
    check(get("home-point-save").disabled, "an unselected search must not save a point");
    get("home-point-results").querySelector("button").click();
    check(get("home-point-input").value.includes("25.033964") && !stored(), "address search did not prefill a point for confirmation");
    await save();
    await until(() => result("ready"), "today's nearby stops");
    const board = get("nearby-next")?.closest(".home-board");
    check(board && board.contains(get("home-today")) && board.contains(get("home-date")) &&
        visible(get("nearby-next")) && visible(get("home-today")), "today’s schedule and next pickup should share one overview");
    check(get("nearby-next").textContent.includes("in 20 h 15 min"), "missing countdown to 20:30");
    check(get("nearby-next").textContent.includes("min walk"), "missing walking time");
    check(get("nearby-next").querySelector('[data-waste-type="general"]') &&
        !get("nearby-next").querySelector('[data-waste-type="recycling"]') &&
        get("home-today").querySelector('[data-stream="recycling"]'), "the stop should show its own accepted materials");
    const additionalStop = get("home-nearby-results").querySelector('[data-stop-id="inside-default"]');
    const alternatives = additionalStop?.closest("details");
    check(alternatives && !alternatives.open, "other upcoming stops should be collapsed initially");
    alternatives.querySelector("summary").click();
    check(alternatives.open && visible(additionalStop), "other stops should expand from the overview");
    const preview = readVisits(201);
    get("nearby-walk").closest("details").querySelector("summary").click();
    get("nearby-walk").click();
    await until(() => get("home-nearby-results").textContent.includes("From current position"), "GPS walking origin");
    check(get("home-nearby-results").querySelector('[data-stop-id="inside-default"]').closest("details").open,
        "recalculating walking times should preserve expanded stops");
    get("nearby-full").click();
    await until(() => get("nearby-distance") && result("ready"), "full timetable");
    check(visible(get("home-page").querySelector("h1")) && visible(get("home-date")) &&
        get("home-date").dateTime === "2026-12-08", "full timetable needs a visible heading and date");
    get("area").click();
    await until(() => visible(get("location-form")) && !visible(get("home-page")), "location settings from the full timetable");
    check(get("location-district").value === "信義區", "location settings lost the saved home district");
    get("location-cancel").click();
    await until(() => visible(get("nearby-distance")) && result("ready"), "full timetable after canceling location settings");
    const {all, filtered} = await checkFullList();
    get("nearby-back").click();
    await until(() => get("nearby-next"), "return from full timetable");
    const home = stored();
    check(home?.lat === 25.033964 && home.lon === 121.564472 && home.area === "taipei" && home.district === "信義區",
        "confirmed household point was not saved with its locality");
    assertPrivate();
    const frame = document.createElement("iframe");
    frame.width = "320";
    frame.height = "568";
    frame.src = "/index.html#home?area=taoyuan&lang=en";
    document.body.append(frame);
    const inside = id => frame.contentDocument?.getElementById(id);
    await until(() => visible(inside("home-point-open")), "dashboard in another municipality");
    check(!inside("home-nearby-results")?.querySelector("[data-stop-id]"), "another municipality exposed the saved home's stops");
    frame.contentWindow.location.hash = "#home?area=taipei&lang=en";
    await until(() => inside("area-place")?.textContent === "Xinyi District" && visible(inside("home-point-open")), "returning to the saved municipality");
    inside("home-point-open").click();
    await until(() => inside("home-point-input")?.value.includes("121.564472"), "stored home on a fresh browser load");
    const locality = () => ["area", "home-district-taipei", "home-district-taoyuan", "home-point"]
        .map(key => localStorage.getItem("tw-guide-" + key)).join("|");
    const beforeDraft = locality();
    inside("home-point-manual").querySelector("summary").click();
    check(frame.contentDocument.documentElement.scrollWidth <= 320 && visible(inside("home-point-input")),
        "the editor should fit at 320px including manual coordinates");
    const draft = inside("home-point-input");
    draft.value = "24.9937, 121.3010";
    for (const name of ["input", "change"]) draft.dispatchEvent(new frame.contentWindow.Event(name, {bubbles: true}));
    check(locality() === beforeDraft, "moving a pin changed the saved municipality");
    inside("home-point-cancel").click();
    await until(() => visible(inside("home-point-open")), "cancel from a narrow viewport");
    check(locality() === beforeDraft && frame.contentDocument.activeElement === inside("home-point-open"),
        "cancel should preserve the home and municipality and return focus");
    frame.remove();

    await openEditor();
    searchAddress("圖書館");
    await until(() => get("home-point-results").querySelector("button"), "a different municipality");
    check(get("home-point-save").disabled && !get("home-point-input").value,
        "searching again should not offer to save the previous pin");
    input("91, 181");
    get("home-point-save").click();
    check(visible(get("home-point-form")) && stored().lat === home.lat, "invalid coordinates replaced the home");
    input("0, 0");
    get("home-point-save").click();
    await until(() => get("home-point-status").textContent.includes("Couldn’t confirm a Taiwan city or county here."),
        "unresolved home point");
    check(stored().lat === home.lat && stored().lon === home.lon, "unresolved coordinates replaced the home");
    input("25.033964, 121.564472");
    const map = get("home-point-map");
    await until(() => visible(get("home-point-retry")), "map recovery control");
    // The test CSP blocks remote tiles. Retry with a local tile to exercise real dragging.
    const tileURL = L.TileLayer.prototype.getTileUrl;
    L.TileLayer.prototype.getTileUrl = () => "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
    get("home-point-retry").click();
    await until(() => visible(map) && map.querySelector(".leaflet-tile-loaded"), "the map after retry");
    const original = get("home-point-input").value;
    const bounds = map.getBoundingClientRect();
    const x = Math.round(bounds.left + bounds.width * 0.3), y = Math.round(bounds.top + bounds.height * 0.45);
    function pointer(target, type, dx, buttons) {
        target.dispatchEvent(new MouseEvent(type, {view: window, bubbles: true, cancelable: true,
            clientX: x + dx, clientY: y, which: 1, button: 0, buttons}));
    }
    pointer(map, "mousedown", 0, 1);
    pointer(map, "mousemove", 18, 1);
    await new Promise(requestAnimationFrame);
    pointer(map, "mousemove", 65, 1);
    await new Promise(requestAnimationFrame);
    pointer(map, "mouseup", 65, 0);
    await until(() => get("home-point-input").value !== original, "dragging the map to update the point");
    L.TileLayer.prototype.getTileUrl = tileURL;
    check(stored().lon === home.lon, "dragging the map wrote an unconfirmed home location");
    get("home-point-cancel").click();
    await until(() => !visible(get("home-point-form")) && result("ready"), "cancel without changing the house");
    get("language").click();
    await until(() => document.documentElement.lang === "zh-Hant-TW" && result("ready"), "Chinese nearby results");
    check(/[\u3400-\u9fff]/.test(get("home-point-open").textContent), "Chinese location action missing");
    get("nearby-full").click();
    await until(() => get("nearby-sort") && result("ready"), "Chinese full timetable");
    for (const id of ["nearby-sort", "nearby-show-past"]) {
        check(/[\u3400-\u9fff]/.test(get(id).labels[0]?.textContent), "Chinese full timetable control is missing its label");
    }
    const saveStop = get("home-nearby-results").querySelector('li[data-stop-id] button[data-save]');
    saveStop.closest("details.visit-options").querySelector("summary").click();
    check(visible(saveStop) && saveStop.textContent.includes("儲存"), "The full timetable needs a visible Chinese save action");
    get("nearby-back").click();
    await until(() => get("nearby-next"), "return from the Chinese full timetable");
    await openEditor();
    input("25.0700，121.5600");
    await save();
    await openEditor();
    input("24.9937, 121.3010");
    await save();
    await until(() => result("unavailable") && get("home-nearby-results").querySelector("[data-nearby-coverage] a[href^='#trucks']"), "the local address timetable for Taoyuan");
    check(new URLSearchParams(get("area").hash.split("?")[1]).get("area") === "taoyuan" && stored().area === "taoyuan",
        "saving a house failed to update the dashboard municipality");
    check(readVisits(Infinity).length === 0, "the Taoyuan home should omit distant Taipei pickups");
    await openEditor();
    searchAddress("圖書館");
    const matches = () => [...get("home-point-results").querySelectorAll("button")];
    await until(() => matches().length === 2, "library choices in a city without mapped collection stops");
    const branch = matches().find(button => button.textContent.includes("桃園分館"));
    check(branch && matches().some(button => button.textContent.includes("總館")), "the search choices need distinct place labels");
    branch.click();
    check(get("home-point-input").value.includes("24.9958") && stored().lat === 24.9937,
        "choosing a location should move the draft pin and wait for confirmation");
    await save();
    check(stored()?.lat === 24.9958 && stored().lon === 121.3107 && stored().area === "taoyuan",
        "saving the selected library should use its coordinates and municipality");
    await openEditor();
    get("home-point-remove").click();
    await until(() => !stored() && !visible(get("home-point-form")), "forget the precise home point");
    check(visible(get("home-point-open")) && visible(get("home-today")) &&
        !get("home-nearby-results")?.querySelector("[data-stop-id]"), "removing the home point should restore the setup action and daily schedule");
    return {preview, all, filtered};
}
try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
