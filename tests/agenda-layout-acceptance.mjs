const NativeDate = Date;
const now = NativeDate.parse("2026-12-15T16:05:00+08:00");
window.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};

const q = selector => document.querySelector(selector);
const box = el => el.getBoundingClientRect();
const check = (condition, message) => { if (!condition) throw Error(message); };
async function until(condition, message) {
  const deadline = performance.now() + 10000;
  while (!condition()) {
    if (performance.now() > deadline) throw Error(message + " at " + location.hash);
    await new Promise(done => setTimeout(done, 25));
  }
}
function resize(width, font = 16) {
  // Resize the content in place, as when unfolding or changing a split window.
  q("main").style.width = width + "px";
  document.documentElement.style.fontSize = font + "px";
}
function across(list) {
  const rows = [...list.children].map(box);
  check(list.scrollWidth <= list.clientWidth + 1, "the list overflows its column");
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], next = rows[i];
    check(next.top >= prev.bottom - 1 || (next.top === prev.top && next.left >= prev.right - 1),
      "visual order differs from keyboard order");
  }
  return rows.filter(row => row.top === rows[0].top).length;
}
function change(el, value) {
  el.focus();
  el.value = value;
  el.dispatchEvent(new Event("change", {bubbles: true}));
}

async function audit() {
  await until(() => q("#schedule-district") && q(".agenda-days"), "Taipei agenda");
  const sizes = [[1220], [688], [320], [920, 32]];
  const daysAcross = sizes.map(size => {
    resize(...size);
    return across(q(".agenda-days"));
  });
  resize(688);
  q('[data-month-jump="2027-01-01"]').click();
  await until(() => document.activeElement.dataset.agendaDate === "2027-01-01", "month jump");
  const district = q("#schedule-district");
  const month = q("#month-2027-01");
  check(box(district).top >= 0 && box(district).bottom <= box(month).top &&
    box(month).bottom <= box(document.activeElement).top && box(document.activeElement).bottom < innerHeight,
    "toolbar obscures the requested day");
  change(district, "信義區");
  const stop = q("#agenda-2027-01-01 .agenda-stops");
  check(document.activeElement === q("#schedule-district") && decodeURIComponent(stop.hash).includes("信義區")
    && stop.hash.includes("2027-01-01"), "district change lost keyboard focus or the linked day");

  localStorage.setItem("tw-guide-home-point", JSON.stringify({area:"taipei", district:"信義區", lat:25.033964, lon:121.564472}));
  location.hash = "home?area=taipei&district=信義區&lang=zh-Hant-TW&pickups=all";
  await until(() => q("#nearby-distance") && q("[data-visits] .visit-options"), "today's timetable");
  change(q("#nearby-distance"), "Infinity");
  const local = q("[data-visits] > .nearby-visits");
  const option = local.children[24].querySelector("summary");
  option.scrollIntoView({block: "start"});
  check(box(q(".nearby-filters")).top >= 0 && box(q(".nearby-filters")).bottom <= box(option).top,
    "pickup filters hide the focused summary");
  change(q("#nearby-sort"), "distance");
  const visits = q("[data-visits] > .nearby-visits");
  check(box(visits).top >= 0 && box(visits).top < innerHeight, "sorting did not reveal the first result");
  const choice = visits.querySelector(".visit-options");
  choice.querySelector("summary").click();
  choice.querySelector("[data-settings]").click();
  const lead = choice.querySelector("[data-lead]");
  change(lead, "8");
  const visitsAcross = sizes.map(size => {
    resize(...size);
    check(choice.open && document.activeElement === lead && lead.value === "8", "editing lost during resize");
    return across(visits);
  });
  resize(320, 32);
  const tiles = [...choice.querySelectorAll(".reminder-day-tile")];
  check(tiles.length === 7 && tiles.every(tile => tile.scrollWidth <= tile.clientWidth + 1),
    "weekday labels or material icons overlap at large text sizes");
  resize(1220);
  const previous = new Set([...visits.querySelectorAll("[data-visit-id]")].map(el => el.dataset.visitId));
  q("[data-more]").click();
  const focused = document.activeElement.closest("[data-visit-id]");
  check(focused && !previous.has(focused.dataset.visitId), "Show more lost keyboard focus");
  check(box(q(".nearby-options")).top >= 0 && box(q(".nearby-options")).right <= box(focused).left,
    "wide filters overlap the expanded timetable");
  return {daysAcross, visitsAcross};
}

try {
  await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
