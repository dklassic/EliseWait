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
        if (performance.now() > deadline) throw Error(label + ": " + document.querySelector("main")?.innerText);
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
    const cancellations = [];
    let rejectCancellation = true;
    const originalFetch = window.fetch;
    window.fetch = async (url, options) => {
        if (String(url).endsWith("api/reminders/cancel")) {
            cancellations.push(JSON.parse(options.body).token);
            return new Response(null, {status: rejectCancellation ? 503 : 204});
        }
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
    check(!field(".reminder-editor") && field(".reminder-confirmed").textContent.includes("測試街") &&
        Date.parse(field(".reminder-confirmed time").dateTime) === Date.parse("2026-12-09T23:52:00+08:00") &&
        document.activeElement === field("[data-settings]"), "save should confirm the stop and alert time and focus Edit");
    check(changes[0].minutes === 15 && changes[0].spot === "測試街" &&
        changes[0].pickup === Date.parse("2026-12-10T00:07:00+08:00") / 1000, "wrong reminder visit or advance");
    field("[data-settings]").click();
    check(field("[data-enable]").disabled && field("[data-lead]").value === "15", "an identical reminder could be submitted again");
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
    field("[data-settings]").click();
    controls().querySelectorAll("[data-call]")[1].click();
    setLead("0");
    field("[data-enable]").click();
    await until(() => field("[data-cancel]") && changes.length === 3, "another one-time pickup");
    check(changes[2].weekly === null && changes[2].minutes === 0 && changes[2].token !== changes[0].token,
        "a second one-time visit should have its own reminder");
    check(changes.every(change => change.english === english), "wrong notification language");

    // Home's Tuesday card just saved Thursday evening at the same address.
    // Tracking the card must open Tuesday's visit, without exposing Thursday's Cancel.
    const home = location.hash;
    const tracked = controls().dataset.reminderId;
    get("nearby-next").querySelector("[data-track-pickup]").click();
    const detail = selector => document.querySelector(".pickup-preview .stop-alerts " + selector);
    await until(() => detail("[data-settings]"), "tracking the original Tuesday visit");
    check(!detail("[data-cancel]") && !detail(".reminder-confirmed"), "tracked pickup exposed a different visit’s saved reminder");
    detail("[data-settings]").click();
    check(detail("[data-call]:checked")?.value === tracked && detail("[data-day]:checked")?.value === "2026-12-08" &&
        detail("[data-once]").checked && !detail("[data-cancel]"), "tracked pickup inherited Thursday’s edit target");
    location.hash = home;
    await until(() => !get("home-page").hidden && get("nearby-next")?.querySelector("[data-settings]"), "return home after tracking");

    // Existing tracker alerts can predate stored spot names and belong to another city.
    const tracker = {area:"kaohsiung", stop:"legacy-stop", date:"2026-12-10", time:"18:45", days:"", stream:""};
    const trackerKey = [tracker.area, tracker.date, tracker.stop].join("|");
    const stored = key => JSON.parse(localStorage.getItem("tw-guide-" + key));
    localStorage.setItem("tw-guide-reminders", JSON.stringify({
        "taipei|2026-12-07|past": {...tracker, area:"taipei", stop:"past", date:"2026-12-07", time:"11:11"},
    }));
    const previous = stored("pickup-push");
    // A weekly reminder keeps the original pickup timestamp as later weeks pass.
    Object.values(previous).find(r => r.weekly).pickup -= 7 * 24 * 3600;
    const once = Object.values(previous).find(r => r.token === changes[2].token);
    localStorage.setItem("tw-guide-pickup-push", JSON.stringify({
        ...previous,
        expired: {...once, token:"expired-token", spot:"Expired visit", pickup:(instant - 60000) / 1000},
        provisional: {...once, token:"provisional-token", spot:"Unconfirmed setting", minutes:null},
    }));
    localStorage.removeItem("tw-guide-home-point");
    window.dispatchEvent(new StorageEvent("storage", {key:"tw-guide-home-point"}));
    const link = get("home-reminders-link");
    check(link && link.getBoundingClientRect().width > 0 && link.querySelector("svg") &&
        (link.getAttribute("aria-label") || link.textContent).trim(), "missing accessible homepage bell link");
    link.click();
    await until(() => location.hash.startsWith("#reminders?") && get("reminders-page")?.querySelector("[data-remove]"), "open reminder list");
    const list = get("reminders-page");
    const rows = () => [...list.querySelectorAll("li")].filter(li => li.querySelector("[data-remove]"));
    const rowAt = time => rows().find(li => li.innerText.includes(time));
    const weekly = () => rowAt("00:07");
    check(rows().length === 2 && weekly() && rowAt("20:30"), "missing saved push reminders");
    // Write in another same-origin document to trigger a native storage event.
    const frame = document.createElement("iframe");
    frame.hidden = true;
    document.body.append(frame);
    frame.contentWindow.localStorage.setItem("tw-guide-reminders", JSON.stringify({...stored("reminders"), [trackerKey]:tracker}));
    await until(() => rowAt("18:45"), "refresh after a tracker reminder is saved in another tab");
    frame.remove();
    check(rows().length === 3 && weekly() && rowAt("20:30") && rowAt("18:45"), "expected three active reminders across both stores");
    check(rowAt("18:45").innerText.includes(tracker.stop), "missing location for an older tracker reminder");
    check(!list.innerText.includes("Expired visit") && !list.innerText.includes("Unconfirmed setting") &&
        !list.innerText.includes("11:11"), "expired or unconfirmed reminders are listed");
    check(weekly().innerText.includes(english ? "Th" : "四") && weekly().innerText.includes(english ? "17 min" : "17 分鐘"),
        "missing weekly reminder schedule");

    async function editAt(time, minutes, toggleRepeat) {
        rowAt(time).querySelector("[data-edit]").click();
        const form = rowAt(time).querySelector("form");
        form.elements.minutes.value = minutes;
        form.elements.minutes.dispatchEvent(new Event("input", {bubbles:true}));
        if (toggleRepeat) form.elements.weekly.click();
        form.requestSubmit();
        await until(() => rowAt(time) && !rowAt(time).querySelector("form"), "save reminder from list");
    }
    await editAt("18:45", "12", false);
    check(stored("reminders")[trackerKey].minutes === 12, "tracker lead was not persisted");
    await editAt("00:07", "8", true);
    check(changes.length === 4 && changes[3].token === changes[0].token && changes[3].minutes === 8 &&
        changes[3].weekly === null && changes[3].pickup === changes[0].pickup,
        "editing an older weekly reminder must reuse its token and next pickup");
    await editAt("00:07", "9", true);
    check(changes[4].weekly?.stop === "morning" && rows().length === 3, "weekly conversion duplicated the reminder");

    const removeAt = time => rowAt(time).querySelector("[data-remove]").click();
    weekly().querySelector("[data-remove]").focus();
    removeAt("00:07");
    await until(() => cancellations.length === 1 && weekly().querySelector("[data-remove]").getAttribute("aria-disabled") !== "true" &&
        weekly().querySelector("[role=status]")?.innerText.trim(), "retryable cancellation error");
    check(document.activeElement === weekly().querySelector("[data-remove]"), "failed cancellation lost keyboard focus");
    check(Object.values(stored("pickup-push")).some(r => r.token === changes[0].token), "failed cancellation erased a reminder");
    rejectCancellation = false;
    removeAt("00:07");
    await until(() => !weekly(), "cancel weekly reminder");
    check(rowAt("20:30").contains(document.activeElement), "keyboard focus did not move to the remaining reminder");
    removeAt("18:45");
    await until(() => !rowAt("18:45"), "cancel tracker alert");
    check(!(trackerKey in stored("reminders")) && cancellations.length === 2, "tracker cancellation should update local storage only");
    removeAt("20:30");
    await until(() => rows().length === 0, "cancel one-time reminder");
    check(cancellations.join() === [changes[0].token, changes[0].token, changes[2].token].join(), "wrong cancellation tokens");
    check((english ? /no .*reminder/i : /尚未|目前沒有|沒有/).test(list.innerText), "missing empty reminder list message");
    list.querySelector("a[href^='#home']").click();
    await until(() => get("home-reminders-link")?.getBoundingClientRect().width > 0, "return to homepage");
    window.fetch = originalFetch;
    return {changes:changes.length};
}
try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || String(error)})});
}
