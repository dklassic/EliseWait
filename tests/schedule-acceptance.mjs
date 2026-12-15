const RealDate = Date;
let instant = RealDate.parse("2026-01-31T00:01:00+08:00");
window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
};
const get = id => document.getElementById(id);
const locationLink = () => new URLSearchParams(get("area").hash.split("?")[1]);
const check = (value, message) => { if (!value) throw Error(message); };
async function until(condition, label) {
    const deadline = performance.now() + 8000;
    while (!condition()) {
        if (performance.now() > deadline) throw Error("Timed out waiting for " + label + " at " + location.hash);
        await new Promise(done => setTimeout(done, 15));
    }
}
const row = date => get("agenda-" + date);
const streams = day => [...day.querySelectorAll("[data-stream]")].map(entry => entry.dataset.stream);
async function audit() {
    await until(() => document.querySelector('#navigation a[href^="#schedule"]'), "home agenda link");
    document.querySelector('#navigation a[href^="#schedule"]').click();
    const page = get("schedule-page");
    await until(() => !page.hidden && page.querySelector(".agenda-day"), "dedicated agenda");
    check(page.dataset.start === "2026-01-31" && page.dataset.end === "2026-03-31", "rolling Taiwan window");
    const days = [...page.querySelectorAll(".agenda-day")];
    check(days.length === 59 && days.at(-1).dataset.date === "2026-03-30", "missing or excess days");
    check(!page.querySelector("table") && days.every((d, i) => !i || d.dataset.date > days[i - 1].dataset.date),
        "days must be listed in chronological order");
    check(page.querySelector('time[aria-current="date"]').dateTime === "2026-01-31", "missing accessible today marker");
    check(page.querySelectorAll(".agenda-month h2").length === 3 && page.querySelectorAll(".agenda-month-jumps a").length === 3,
        "every displayed month needs a heading and a usable jump");
    check(document.querySelector('#navigation [aria-current="page"]').hash.startsWith("#schedule?"), "active agenda service");

    const monday = row("2026-02-02"), tuesday = row("2026-02-03"), sunday = row("2026-02-01");
    check(streams(monday).join(",") === "garbage,recycling,food", "weekday streams must be visible together");
    const group = monday.querySelector(".agenda-groups");
    check(group.getClientRects().length && !group.closest("details") && /flat recyclables/i.test(group.textContent),
        "read recycling groups without opening a row");
    check(/three-dimensional recyclables/i.test(tuesday.querySelector(".agenda-groups").textContent), "wrong Tuesday group");
    check(sunday.dataset.status === "off" && !streams(sunday).length && sunday.querySelector(".agenda-status").textContent, "regular day off");
    const suspended = row("2026-02-17");
    check(suspended.dataset.status === "suspended" && !streams(suspended).length && suspended.querySelector(".agenda-note").getClientRects().length,
        "holidays must expose their notice in the list");
    check(suspended.querySelector(".agenda-source").hostname === "www.dep.gov.taipei", "missing holiday source");
    const guide = await (await fetch("/data/guide.json")).json();
    const cal = guide.calendars.taipei;
    const cited = (day, address) => [...day.querySelectorAll(".agenda-source")].find(a => a.href === address);
    const commonSources = page.querySelector(".schedule-heading");
    for (const [day, address] of [
        [commonSources, cal.source_url], [commonSources, cal.recycling_group[0].source_url],
        [suspended, cal.exception.find(notice => notice.dates.includes("2026-02-17")).source_url],
    ]) {
        const reference = cited(day, address)?.closest("li");
        for (const field of ["publisher_updated", "app_checked", "app_updated"]) {
            check(reference?.querySelector('[data-source-date="' + field + '"]')?.textContent, "missing " + field + " on " + address);
        }
    }
    check(!monday.querySelector(".agenda-source"), "routine day repeated the common timetable");
    check(!cited(suspended, cal.source_url), "suspension cited the routine timetable");
    check(suspended.querySelector(".agenda-stops").hash.includes("date=2026-02-17"), "day lost in stop lookup");
    check(row("2026-02-16").dataset.status === "special", "special-service day");

    page.querySelector('[data-month-jump="2026-03-01"]').click();
    await until(() => page.dataset.date === "2026-03-01" && document.activeElement?.dataset.agendaDate === "2026-03-01",
        "month jump and focus");
    const jumped = row("2026-03-01").getBoundingClientRect();
    check(jumped.bottom > 0 && jumped.top < innerHeight, "month jump did not scroll to a visible row");
    row("2026-02-16").querySelector(".agenda-date").click();
    await until(() => page.dataset.date === "2026-02-16", "day permalink");
    get("language").click();
    await until(() => page.querySelector("h1").textContent === "收運日程", "agenda language");
    check(page.dataset.date === "2026-02-16" && row("2026-02-16").dataset.selected === "true", "language reset the linked date");

    location.hash = "schedule?area=new-taipei&lang=en&date=2026-02-01";
    await until(() => locationLink().get("area") === "new-taipei" && get("schedule-district")?.querySelector('option[value="板橋區"]'), "district schedule");
    const picker = get("schedule-district");
    picker.value = "板橋區";
    picker.dispatchEvent(new Event("change", {bubbles: true}));
    const truckLink = new URLSearchParams(row("2026-02-01").querySelector(".agenda-stops").hash.split("?")[1]);
    check(truckLink.get("district") === "板橋區" && truckLink.get("date") === "2026-02-01", "district or date lost on stop map link");
    check(get("schedule-district").selectedOptions[0].textContent.includes("Banqiao"), "bilingual district label");
    check(get("area-place").textContent === "Banqiao District" && get("area-city").textContent === "New Taipei City" &&
        locationLink().get("district") === "板橋區",
        "top bar did not follow the agenda district picker");
    check(/stops/i.test(page.querySelector(".agenda-scope").textContent), "missing district scope");
    document.querySelector('#navigation a[href^="#guide"]').click();
    await until(() => !get("guide").hidden, "sorting guide");
    check(!get("week-card") && !document.querySelector("#guide .schedule-card"), "weekly calendar still in guide");
    check(new URLSearchParams(location.hash.split("?")[1]).get("district") === "板橋區", "district lost on item lookup");

    location.hash = "schedule?area=hsinchu-city&lang=en&date=2026-02-01";
    await until(() => !page.hidden && row("2026-02-01")?.querySelector(".agenda-note")?.textContent.includes("designated stops"), "Hsinchu Sunday");
    check(streams(row("2026-02-01")).join(",") === "garbage,food", "Sunday fixed-stop materials");

    async function openDistrict(area, district, lang, date, selected = date) {
        location.hash = "schedule?" + new URLSearchParams({area, district, lang, date});
        await until(() => !page.hidden && locationLink().get("area") === area && document.documentElement.lang === lang &&
            get("schedule-district")?.value === district && page.dataset.date === selected, "district deep link for " + district);
    }
    await openDistrict("taoyuan", "桃園區", "en", "2026-02-04");
    const recyclingDates = ["02", "03", "04", "05", "06", "07", "08"]
        .filter(day => streams(row("2026-02-" + day)).includes("recycling"));
    check(recyclingDates.join(",") === "02,03,05,06,07", "Taoyuan District five-day recycling schedule");
    const choices = get("schedule-district");
    choices.value = "復興區";
    choices.dispatchEvent(new Event("change", {bubbles: true}));
    const fuxing = () => get("schedule-district").selectedOptions[0].textContent;
    check(fuxing().includes("Fuxing") && row("2026-02-04").dataset.status === "scheduled" &&
        streams(row("2026-02-04")).includes("recycling"), "Fuxing Wednesday route");
    get("language").click();
    await until(() => document.documentElement.lang === "zh-Hant-TW" && fuxing() === "復興區", "localized Fuxing picker");
    const retained = new URLSearchParams(location.hash.split("?")[1]);
    check(retained.get("district") === "復興區" && retained.get("date") === "2026-02-04", "locality/date lost in translated link");
    await openDistrict("taoyuan", retained.get("district"), "zh-Hant-TW", retained.get("date"));

    await openDistrict("yilan", "宜蘭市", "en", "2026-02-20");
    check(row("2026-02-20").dataset.status === "special" &&
        row("2026-02-20").querySelector(".agenda-note").textContent.includes("Hemu Road"), "missing Yilan City fixed-point exception");
    const yilanGroup = row("2026-02-02").querySelector(".agenda-groups");
    check(yilanGroup?.textContent.includes("glass bottles") &&
        [...page.querySelectorAll(".schedule-heading .agenda-source")].some(a => a.hostname === "www.ilepb.gov.tw"),
        "the stop feed hid Yilan's municipal recycling categories or their source");
    await openDistrict("yilan", "頭城鎮", "en", "2026-02-20");
    check(row("2026-02-20").dataset.status === "suspended" && !streams(row("2026-02-20")).length,
        "Toucheng inherited a neighboring city's fixed-point operation");

    instant = RealDate.parse("2026-12-03T00:01:00+08:00");
    await openDistrict("lienchiang", "南竿鄉", "en", "2026-12-10");
    const exchange = row("2026-12-10");
    const events = [...exchange.querySelectorAll(".collection-events li")];
    check(streams(exchange).join(",") === "garbage,food" && exchange.dataset.status === "scheduled",
        "December exchange incorrectly overrides Nangan's street collection");
    check(events.length === 2 && events.some(e => e.textContent.includes("Fuxing")) &&
        events.some(e => e.textContent.includes("14:30–15:30")) && events.every(e => e.querySelector("a")?.hostname === "www.matsu-news.gov.tw"),
        "missing township exchange sessions, times or notice");
    instant = RealDate.parse("2026-01-31T00:01:00+08:00");
    await openDistrict("lienchiang", "莒光鄉", "en", "2050-01-01", "2026-01-31");
    check(row("2026-02-01").dataset.status === "unknown" && !streams(row("2026-02-01")).length,
        "conflicting official Sunday timetables cannot establish normal service");
    check(row("2026-02-06").dataset.status === "unknown" && row("2026-02-07").dataset.status === "scheduled" &&
        /Friday.*Sunday/.test(page.querySelector(".agenda-scope").textContent), "Juguang's Friday/Sunday uncertainty lost its scope");
    check([...page.querySelectorAll(".schedule-heading .agenda-source")].some(a => a.hostname === "www.chukuang.gov.tw"),
        "missing published Juguang township timetable");
    location.hash = "schedule?" + new URLSearchParams({area: "lienchiang", district: "莒光鄉", lang: "en", date: "2026-02-30"});
    await until(() => new URLSearchParams(location.hash.split("?")[1]).get("date") === "2026-01-31", "invalid date permalink recovery");
    instant = RealDate.parse("2026-02-01T00:01:00+08:00");
    dispatchEvent(new Event("pageshow"));
    check(page.dataset.start === "2026-02-01" && !row("2026-01-31"), "stale date range after wake");

    const frame = document.createElement("iframe");
    frame.style.cssText = "display:block;border:0;width:320px;height:780px";
    frame.src = "/index.html#schedule?area=taipei&lang=en&district=" + encodeURIComponent("信義區");
    document.body.prepend(frame);
    await until(() => frame.contentDocument?.querySelector(".agenda-day"), "narrow agenda");
    const widths = [320, 390, 800];
    for (const width of widths) {
        frame.style.width = width + "px";
        await new Promise(requestAnimationFrame);
        const doc = frame.contentDocument;
        if (doc.documentElement.scrollWidth > width + 1) {
            const overflowing = [...doc.querySelectorAll("body *")].find(el => el.getBoundingClientRect().right > width + 1);
            throw Error(`Horizontal overflow at ${width}px: ${doc.documentElement.scrollWidth}px wide, first overflowing element ${overflowing?.outerHTML.slice(0, 150)}`);
        }
        const nav = doc.querySelector("#navigation").getBoundingClientRect();
        const pref = doc.querySelector(".preferences").getBoundingClientRect();
        check(nav.right <= pref.left + 1 || nav.top >= pref.bottom - 1, "overlapping header at " + width);
        const brand = doc.querySelector(".brand").getBoundingClientRect();
        check(brand.right <= pref.left && brand.top < pref.bottom && pref.top < brand.bottom,
            "location left the brand row at " + width);
        const place = doc.getElementById("area-place");
        check(doc.querySelector("#area svg")?.getBoundingClientRect().width > 0, "location link lost its icon at " + width);
        check(place.textContent === "Xinyi District" && place.scrollWidth <= place.clientWidth + 1 &&
            place.getBoundingClientRect().right <= width, "clipped district at " + width);
        const links = [...doc.querySelectorAll(".agenda-month-jumps a")].map(a => a.getBoundingClientRect());
        check(links.length >= 2 && links.every(r => r.left >= 0 && r.right <= width), "month jumps outside narrow viewport");
    }
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    const nav = doc.getElementById("navigation");
    for (const language of ["en", "zh-Hant-TW"]) {
        if (doc.documentElement.lang !== language) doc.getElementById("language").click();
        await until(() => doc.documentElement.lang === language, "navigation language");
        for (const width of [320, 390, 560, 561]) {
            frame.style.width = width + "px";
            await new Promise(requestAnimationFrame);
            if (width === 561) {
                check(win.getComputedStyle(nav).position !== "fixed" && nav.querySelector(".nav-full").offsetWidth > 0,
                    "full navigation should return above the phone breakpoint");
                continue;
            }
            win.scrollTo(0, doc.documentElement.scrollHeight);
            const bar = nav.getBoundingClientRect();
            check(bar.bottom === win.innerHeight && doc.querySelector("footer").getBoundingClientRect().bottom <= bar.top + 1,
                "bottom navigation covers the footer at " + width);
            check(nav.children.length === 4 && [...nav.children].every(link => {
                const target = link.getBoundingClientRect();
                const label = link.querySelector(".nav-short").getBoundingClientRect();
                return target.top === nav.firstElementChild.getBoundingClientRect().top && target.height >= 44 &&
                    target.width >= 44 && target.left >= bar.left && target.right <= bar.right &&
                    label.width > 0 && label.left >= target.left && label.right <= target.right;
            }), "bottom navigation targets or labels do not fit at " + width + " in " + language);
        }
    }
    frame.style.width = "320px";
    doc.getElementById("area").click();
    await until(() => nav.hidden, "location picker");
    check(nav.getClientRects().length === 0 && win.getComputedStyle(doc.body).paddingBottom === "0px",
        "location picker kept the bottom navigation or its reserved space");
    return {days: days.length, widths};
}
try {
    await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
    await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
