const NativeDate = Date;
let instant = NativeDate.parse("2026-12-08T00:15:00+08:00");
window.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
};

// Run the dashboard's next minute boundary on demand while normal page timers keep running.
const nativeTimeout = window.setTimeout.bind(window);
const minuteTimers = [];
window.setTimeout = (callback, delay, ...args) => {
    const id = nativeTimeout(callback, delay, ...args);
    if (delay === 60000) minuteTimers.push(() => {
        clearTimeout(id);
        callback(...args);
    });
    return id;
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
    const field = selector => controls().querySelector(selector);
    const day = date => field(`[data-day][value="${date}"]`);
    const setLead = value => {
        const input = field("[data-lead]");
        input.value = value;
        input.dispatchEvent(new Event("input", {bubbles:true}));
    };
    const verifyPreview = (when, display) => {
        const time = field("[data-preview] time");
        check(time && Date.parse(time.dateTime) === Date.parse(when) &&
            /(?:9 Dec|Dec(?:ember)? 0?9|12[月/-]0?9)/i.test(time.textContent) && time.textContent.includes(display),
            "unexpected Taiwan reminder preview for " + when + ": " + time?.outerHTML);
    };
    const english = document.documentElement.lang === "en";
    const week = [...controls().querySelectorAll("[data-day]")];
    const labels = week.map(input => input.closest("label").innerText.trim());
    check(labels.join(" ") === (english ? "Mon Tue Wed Thu Fri Sat Sun" : "一 二 三 四 五 六 日"),
        "unexpected visible weekday labels: " + labels.join(" "));
    check(week.map(input => input.value.slice(8)).join(" ") === "14 08 09 10 11 12 13" && day("2026-12-08").checked,
        "weekday order changed the selected pickup date");
    check(week.every(input => input.getAttribute("aria-label")?.includes(input.value)),
        "a weekday has no accessible pickup date");
    const wednesday = day("2026-12-09");
    check(wednesday.disabled && wednesday.getAttribute("aria-label").includes(english ? "No scheduled pickup" : "無排定收運"),
        "no-service Wednesday is available or missing its accessible status");
    const marker = (date, type) => day(date).closest("label").querySelector(`[data-waste-type="${type}"] svg`)?.getBoundingClientRect();
    const food = marker("2026-12-10", "food"), recycling = marker("2026-12-10", "recycling");
    check(food?.width > 0 && recycling?.width > 0 && Math.abs(food.x - recycling.x) <= 1 &&
        (food.bottom <= recycling.top || recycling.bottom <= food.top), "Thursday’s material icons should stack vertically");
    check(Math.abs(food.y - marker("2026-12-08", "food")?.y) <= 1, "food scraps should occupy the same row on both days");
    check(field("[data-once]").checked && !field("[data-weekly]").checked, "new reminder should default to one time");
    check([...controls().querySelectorAll("[data-preset]")].map(b => b.innerText.trim()).join(",") === "5,10,15,30",
        "presets should show only their minute values");
    check(field('[data-preset="5"]').disabled, "a reminder due now can be selected");
    setLead("4");
    check(field('[data-step="1"]').disabled, "stepper allows reminders due in the past or now");
    setLead("0");
    check(field('[data-step="-1"]').disabled, "stepper allows negative lead time");

    week[0].click();
    check(day("2026-12-14").checked && Date.parse(field("[data-preview] time").dateTime) === Date.parse("2026-12-14T00:15:00+08:00"),
        "Monday should target its next occurrence in Taiwan");
    day("2026-12-10").click();
    const calls = controls().querySelectorAll("[data-call]");
    check(calls.length === 2, "both Thursday pickup times must be selectable");
    calls[1].click();
    check(field("[data-call]:checked").closest("label").textContent.includes("20:30"), "wrong time after selecting the second visit");
    controls().querySelector("[data-call]").click();
    field('[data-preset="15"]').click();
    check(field('[data-preset="15"]').getAttribute("aria-pressed") === "true", "preset selection is missing");
    verifyPreview("2026-12-09T23:52:00+08:00", "23:52");
    field('[data-step="1"]').click();
    check(field("[data-lead]").value === "16", "plus did not add one minute");
    check(!field('[data-preset][aria-pressed="true"]'), "custom lead still selects a preset");
    verifyPreview("2026-12-09T23:51:00+08:00", "23:51");
    field('[data-step="-1"]').click();
    check(field("[data-lead]").value === "15", "minus did not subtract one minute");
    field("[data-enable]").click();
    await until(() => controls().querySelector("[data-cancel]"), "a scheduled spot reminder");
    check(changes[0].minutes === 15 && changes[0].spot === "測試街" &&
        changes[0].pickup === Date.parse("2026-12-10T00:07:00+08:00") / 1000, "wrong reminder visit or advance");
    for (const value of ["-1", "1.5", "999999", ""]) {
        setLead(value);
        check(controls().querySelector("[data-enable]").disabled, "invalid minutes accepted");
        check(!field("[data-preview] time"), "invalid input left a stale scheduled time");
    }
    field("[data-weekly]").click();
    check(field("[data-weekly]").checked && !field("[data-once]").checked, "repeat options are not mutually exclusive");
    setLead("17");
    verifyPreview("2026-12-09T23:50:00+08:00", "23:50");
    field("[data-lead]").focus();
    const countdown = () => get("nearby-next").querySelector(".nearby-countdown").textContent;
    const previousCountdown = countdown();
    instant += 60000;
    for (const tick of minuteTimers.splice(0)) tick();
    await until(() => countdown() !== previousCountdown, "the dashboard countdown to refresh");
    check(document.activeElement === field("[data-lead]") && field("[data-lead]").value === "17",
        "minute refresh interrupted editing the reminder lead");
    field("[data-enable]").click();
    await until(() => changes.length === 2 && !controls().querySelector("[data-cancel]").disabled, "updated lead time");
    check(changes[1].token === changes[0].token && changes[1].minutes === 17, "custom update duplicated the reminder");
    check(changes[0].weekly === null && changes[1].weekly?.stop === "morning" && changes[1].weekly.area === "taipei", "wrong weekly rule");
    const list = get("home-weekly-reminders");
    check(changes.every(change => change.english === english), "wrong notification language");
    check(list.textContent.includes(english ? "Th" : "四") && list.textContent.includes("00:07") &&
        list.textContent.includes(english ? "17 min" : "17 分鐘"), "missing weekly settings");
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
