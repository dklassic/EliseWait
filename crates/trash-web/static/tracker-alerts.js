import {esc, icon, readLocal, saveLocal, t} from "./common.js";
import {eligible, loadPlaceSnapshot, trackerPickupTime} from "./stop-schedules.js";

const keyFor = entry => [entry.area, entry.date, entry.stop].join("|");
const saved = () => readLocal("reminders", {});
const pickup = entry => trackerPickupTime(entry.date, entry.time);
const due = entry => pickup(entry) - (entry.minutes ?? 5) * 60000;
const lead = entry => Math.max(0, Math.min(5, Math.ceil((pickup(entry) - Date.now()) / 60000) - 1));
const itemDays = days => Array.isArray(days) ? days : (days || "").split(",").filter(Boolean).map(Number);
const taiwanClock = new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});

function label(active, entry) {
  if (active && Number.isFinite(due(active))) return t("取消頁內提醒", "Cancel in-page alert") + " · " + taiwanClock.format(due(active));
  const minutes = lead(entry);
  return minutes ? t(`頁內提醒 · ${minutes} 分鐘前`, `Alert in this tab · ${minutes} min`) : t("頁內提醒 · 收運時", "Alert in this tab · at pickup");
}

export function trackerReminderControl(area, row, date, stream, days) {
  const entry = {area, date, time: row.time, stop: row.id, spot: row.addr || row.route || row.id, stream, days: itemDays(days)};
  if (!(pickup(entry) > Date.now())) return "";
  const active = saved()[keyFor(entry)];
  return `<button type="button" data-remind="${esc(row.id)}" data-tracker-entry="${esc(JSON.stringify(entry))}"
    aria-pressed="${!!active}">${icon("clock")} <span>${esc(label(active, entry))}</span></button>`;
}

function syncControls(entries) {
  for (const button of document.querySelectorAll("[data-tracker-entry]")) {
    const entry = JSON.parse(button.dataset.trackerEntry);
    const active = entries[keyFor(entry)];
    button.setAttribute("aria-pressed", String(!!active));
    button.querySelector("span").textContent = label(active, entry);
    button.disabled = !active && pickup(entry) <= Date.now();
  }
}

function announce(messages) {
  let banner = document.getElementById("tracker-alert");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "tracker-alert";
    banner.innerHTML = '<div role="alert"></div><button type="button"></button>';
    banner.querySelector("button").onclick = () => banner.remove();
    document.body.append(banner);
  }
  banner.querySelector("button").textContent = t("關閉", "Dismiss");
  for (const text of messages) {
    const line = document.createElement("p");
    line.textContent = text;
    banner.firstElementChild.append(line);
  }
}

// A single foreground clock survives navigation. Check the saved municipality's
// timetable when an alert is due, even while viewing a different stop or area.
export function startTrackerAlerts(guide) {
  let timer, generation = 0;
  async function check() {
    clearTimeout(timer);
    const version = ++generation;
    if (document.hidden) return;
    const entries = saved();
    syncControls(entries);
    const ready = Object.entries(entries).filter(([, entry]) => !entry || !(due(entry) > Date.now()));
    const results = await Promise.all(ready.map(async ([key, entry]) => {
      if (!entry || !(pickup(entry) + 60000 > Date.now())) return {key};
      const area = guide.areas.find(area => area.id === entry.area);
      if (!area?.schedule_source) return {key};
      let snapshot;
      try { snapshot = await loadPlaceSnapshot(area.schedule_source); }
      catch { return null; } // Retry while the pickup is still upcoming.
      const row = snapshot.records.find(r => r.id === entry.stop);
      const matches = row && row.time === entry.time &&
        eligible(row, entry.date, entry.stream, itemDays(entry.days), guide.calendars[area.id], guide.daily_routes?.[area.id]?.reported_streams);
      const heading = matches ? t("收運提醒", "Pickup reminder") : t("班次已變更，請確認班表", "Pickup changed. Check the timetable");
      return {key, message: [heading, entry.time, row?.addr || entry.spot || entry.stop].join(" · ")};
    }));
    if (version !== generation || document.hidden) return;
    const latest = saved();
    const messages = [];
    let changed = false;
    for (const result of results) {
      if (!result || JSON.stringify(entries[result.key]) !== JSON.stringify(latest[result.key])) continue;
      if (result.message) messages.push(result.message);
      delete latest[result.key];
      changed = true;
    }
    if (changed) {
      saveLocal("reminders", latest);
      syncControls(latest);
      document.getElementById("reminders-page")?.dispatchEvent(new Event("refresh"));
    }
    if (messages.length) announce(messages);
    const next = Math.min(...Object.values(latest).filter(Boolean).map(due));
    if (Number.isFinite(next)) timer = setTimeout(check, Math.min(86400000, next <= Date.now() ? 15000 : next - Date.now()));
  }

  function toggle(event) {
    const button = event.target.closest("button[data-tracker-entry]");
    if (!button || button.disabled) return;
    const entry = JSON.parse(button.dataset.trackerEntry);
    const key = keyFor(entry);
    const entries = saved();
    const removing = !!entries[key];
    if (removing) delete entries[key];
    else if (pickup(entry) > Date.now()) entries[key] = {...entry, minutes: lead(entry)};
    else return void check();
    saveLocal("reminders", entries);
    const status = button.closest(".visit-options")?.querySelector("[data-alert-feedback]") ||
      button.closest(".tracker-popup")?.querySelector("[data-popup-feedback]") ||
      document.getElementById("reminder-state");
    if (status) status.textContent = !!saved()[key] === removing
      ? t("無法儲存變更，請允許本站儲存資料。", "Changes could not be saved. Allow site storage.")
      : removing ? t("已取消頁內提醒。", "In-page alert cancelled.")
      : t("請保持此分頁在前景才能收到提醒。", "Keep this tab visible to receive the alert.");
    void check();
  }
  document.addEventListener("click", toggle, true);
  document.addEventListener("visibilitychange", check);
  document.addEventListener("tracker-alerts-changed", check);
  window.addEventListener("pageshow", check);
  window.addEventListener("storage", event => {
    if (event.key === "tw-guide-reminders" || event.key === null) void check();
  });
  void check();
}
