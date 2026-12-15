export const $ = (id) => document.getElementById(id);
export const zh = "zh-Hant-TW";
export const state = {
  lang: zh,
  area: "",
  view: "home",
  query: "",
  step: "",
  item: "",
  condition: "",
  category: "",
  tag: "",
  date: "",
  stream: "",
  days: "",
  district: "",
  village: "",
};
export const t = (chinese, english) =>
  state.lang === "en" ? english : chinese;
export const local = (entry) => entry?.[state.lang] || "";
export const areaName = (a) => (state.lang === "en" ? a.name_en : a.name_zh);
export const streams = {
  recycling: ["資源回收", "Recycling"],
  food: ["廚餘", "Food scraps"],
  general: ["一般垃圾", "General waste"],
  bulky: ["大型廢棄物", "Bulky items"],
  check: ["洽清潔隊確認分類", "Confirm with the cleaning team"],
};
export const streamName = (key) => (streams[key] ? t(...streams[key]) : key);
export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function url(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? esc(u.href) : "#";
  } catch {
    return "#";
  }
}
export function readRoute({hash, search} = location) {
  const fragment = hash.slice(1);
  const separator = fragment.indexOf("?");
  if (separator < 0) return {path: fragment, params: new URLSearchParams(hash ? "" : search)};
  return {path: fragment.slice(0, separator), params: new URLSearchParams(fragment.slice(separator + 1))};
}

export function route(view, changed = {}) {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries({
    area: state.area,
    lang: state.lang,
    ...changed,
  })) {
    // An omitted district uses the saved preference. An explicit empty one means all districts.
    if (value || (key === "district" && value === "")) p.set(key, value);
  }
  return "#" + view + "?" + p;
}
export function readLocal(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem("tw-guide-" + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export function saveLocal(key, value) {
  try {
    localStorage.setItem("tw-guide-" + key, JSON.stringify(value));
  } catch {
    /* private browsing */
  }
}
const paths = {
  home: '<path d="m3 10 9-7 9 7v10h-6v-7H9v7H3z"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  guide:
    '<path d="M3 4h6a4 4 0 0 1 3 2 4 4 0 0 1 3-2h6v15h-6a4 4 0 0 0-3 2 4 4 0 0 0-3-2H3ZM12 6v15"/>',
  truck:
    '<path d="M2 5h12v12H2zM14 9h4l4 4v4h-8"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  bin: '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>',
  clothing: '<path d="m8 3-6 4 3 5 3-2v11h8V10l3 2 3-5-6-4a4 4 0 0 1-8 0Z"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  recycling:
    '<path d="m7 8 3-5a2 2 0 0 1 4 0l3 5m0-5v5h-5m7 3 3 5a2 2 0 0 1-2 3h-6m3 3-3-3 3-3M9 19H4a2 2 0 0 1-2-3l3-5m-4 1 4-1 2 4"/>',
  food: '<path d="M19 3C7 3 2 8 4 15c2 7 12 6 14-1 1-3 1-7 1-11ZM4 21l10-12"/>',
  general:
    '<path d="m9 4 3 1 3-1-2 5 6 8c1 2 0 4-3 4H8c-3 0-4-2-3-4l6-8zM9 10h6"/>',
  bulky:
    '<path d="M5 12V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5M5 16h14M4 20v-3c-1-1-2-2-2-4 0-3 4-3 4 0v1h12v-1c0-3 4-3 4 0 0 2-1 3-2 4v3"/>',
  locate:
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  bell: '<path d="M18 9a6 6 0 0 0-12 0c0 5-2 6-3 8h18c-1-2-3-3-3-8ZM10 20a2.2 2.2 0 0 0 4 0"/>',
  unconfirmed: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1-1.5 2.5M12 16.5v.1"/>',
  star: '<path d="m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"/>',
};
export const icon = (name) =>
  '<svg aria-hidden="true" class="ico" viewBox="0 0 24 24">' +
  (paths[name] || "") +
  "</svg>";
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export function offsetDate(date, days) {
  const d = new Date(date + "T12:00:00+08:00");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const weekday = (date) =>
  new Date(date + "T12:00:00+08:00").getUTCDay() || 7;
export const shortWeekday = day =>
  t("週" + weekdayLabel(day), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day - 1]);
export const weekdayLabel = (day) =>
  t(
    ["一", "二", "三", "四", "五", "六", "日"][day - 1],
    ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"][day - 1],
  );
export const exception = (cal, date) =>
  cal?.exception?.find((x) => x.dates.includes(date));
export async function json(path) {
  const r = await fetch(path);
  if (!r.ok) throw Error("HTTP " + r.status);
  return r.json();
}
