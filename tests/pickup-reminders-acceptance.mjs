const NativeDate = Date;
const instant = NativeDate.parse("2026-12-08T00:15:00+08:00");
window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
};

const get = id => document.getElementById(id);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(predicate, label) {
    const deadline = performance.now() + 8000;
    while (!predicate()) {
        if (performance.now() > deadline) throw Error(label + ": " + get("home-nearby-results")?.textContent);
        await new Promise(resolve => setTimeout(resolve, 25));
    }
}
async function audit() {
    localStorage.setItem("tw-guide-home-point", JSON.stringify({area:"taipei", lat:25.033964, lon:121.564472}));
    await until(() => get("home-page"), "homepage");
    window.dispatchEvent(new StorageEvent("storage", {key:"tw-guide-home-point"}));
    await until(() => get("nearby-next")?.querySelector("[data-reminder-id]"), "pickup reminder");
    const controls = () => get("nearby-next").querySelector("[data-reminder-id]");
    const changes = [];
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
        if (String(url).includes("api/reminders")) {
            if (options?.body) changes.push(JSON.parse(options.body));
            return Response.json({key:"AQ"});
        }
        return originalFetch(url, options);
    };
    Object.defineProperty(window, "Notification", {configurable:true, value:{permission:"granted"}});
    Object.defineProperty(navigator.serviceWorker, "getRegistration", {configurable:true, value:async () =>
        ({active:true, pushManager:{getSubscription:async () => ({endpoint:"test-subscription"})}})});
    controls().querySelector("[data-settings]").click();
    const rows = controls().querySelectorAll(".reminder-day");
    check(rows.length === 7 && rows[0].querySelector("input").checked, "today must be selected");
    check(rows[1].querySelector("input").disabled, "no-service Wednesday can be selected");
    check(rows[2].querySelector('[data-waste-type="recycling"]'), "Thursday recycling is missing");
    check([...controls().querySelectorAll("[data-preset]")].map(b => b.dataset.preset).join(",") === "5,10,15,30", "unexpected presets");
    rows[2].querySelector("input").click();
    controls().querySelector('[data-preset="15"]').click();
    controls().querySelector("[data-enable]").click();
    await until(() => controls().querySelector("[data-cancel]"), "a scheduled spot reminder");
    check(changes[0].minutes === 15 && changes[0].spot.includes("latest") &&
        changes[0].pickup === Date.parse("2026-12-10T20:30:00+08:00") / 1000, "wrong reminder visit or advance");
    const custom = controls().querySelector("[data-lead]");
    for (const value of ["-1", "1.5", "999999", ""]) {
        custom.value = value;
        custom.dispatchEvent(new Event("input", {bubbles:true}));
        check(controls().querySelector("[data-enable]").disabled, "invalid minutes accepted");
    }
    controls().querySelector("[data-weekly]").click();
    custom.value = "17";
    custom.dispatchEvent(new Event("input", {bubbles:true}));
    controls().querySelector("[data-enable]").click();
    await until(() => changes.length === 2 && !controls().querySelector("[data-cancel]").disabled, "updated lead time");
    check(changes[1].token === changes[0].token && changes[1].minutes === 17, "custom update duplicated the reminder");
    check(changes[0].weekly === null && changes[1].weekly?.stop === "latest" && changes[1].weekly.area === "taipei", "wrong weekly rule");
    const list = get("home-weekly-reminders");
    check(list.textContent.includes("Th") && list.textContent.includes("20:30") && list.textContent.includes("17 min"), "missing weekly settings");
    list.querySelector("[data-remove]").click();
    await until(() => get("home-weekly-reminders").hidden, "recurring reminder cancellation");
    check(changes[2].token === changes[0].token, "cancel targeted a different visit");
    window.fetch = originalFetch;
    return {changes:changes.length};
}
try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
