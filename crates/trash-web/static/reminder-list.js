import { areaName, esc, readLocal, route, saveLocal, state, t, weekdayLabel } from "./common.js";
import { cancelPushReminder, pickupReminders } from "./pickup-reminders.js";
import { trackerPickupTime } from "./stop-schedules.js";

const cancelling = new Set();

function savedReminders() {
  const once = [], weekly = [];
  for (const [id, entry] of Object.entries(pickupReminders())) {
    // A push token is reserved locally before the scheduling request is confirmed.
    if (entry.minutes == null) continue;
    let area;
    try { [area] = JSON.parse(id); } catch { /* A saved reminder can still be cancelled without an area. */ }
    const row = {...entry, id, area, pickup: entry.pickup * 1000, push: true};
    (entry.weekly ? weekly : once).push(row);
  }
  for (const [id, entry] of Object.entries(readLocal("reminders", {}))) {
    if (!entry) continue;
    const pickup = trackerPickupTime(entry.date, entry.time);
    if (pickup > Date.now()) once.push({...entry, id, pickup, minutes: 5, spot: entry.spot || entry.stop});
  }
  once.sort((a, b) => a.pickup - b.pickup);
  weekly.sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
  return {once, weekly};
}

export function renderReminderList(container, areas) {
  const municipalities = new Map(areas.map(area => [area.id, areaName(area)]));
  const dateTime = new Intl.DateTimeFormat(state.lang === "en" ? "en-GB" : state.lang, {
    timeZone: "Asia/Taipei", dateStyle: "medium", timeStyle: "short", hourCycle: "h23",
  });
  const weekday = new Intl.DateTimeFormat("en", {timeZone: "Asia/Taipei", weekday: "long"});
  container.innerHTML = `<div class="page-title"><a href="${esc(route("home", {district: state.district}))}">${t("返回首頁", "Back to home")}</a>
    <h1>${t("收運提醒", "Pickup reminders")}</h1></div>
    <div class="panel"><div data-list></div><p class="meta" role="status"></p></div>`;
  const list = container.querySelector("[data-list]");
  const status = container.querySelector("[role=status]");
  let expiryTimer;

  function row(entry) {
    const spot = [municipalities.get(entry.area), entry.spot].filter(Boolean).join(" · ");
    const when = entry.weekly
      ? t("每週" + weekdayLabel(entry.day), "Every " + weekday.format(entry.pickup)) + " " + entry.time
      : dateTime.format(entry.pickup);
    const channel = entry.push ? t("推播通知", "Push notification") : t("垃圾車頁面開啟時提醒", "In the open truck tracker");
    const lead = entry.minutes === 0 ? t("收運時提醒", "At pickup time") : t(`提前 ${entry.minutes} 分鐘`, `${entry.minutes} min before`);
    const cancelLabel = t("取消提醒", "Cancel reminder");
    const busy = entry.push && cancelling.has(entry.token);
    return `<li><div><strong>${esc(spot)}</strong><p>${esc(when)}</p><small>${esc(lead)} · ${channel}</small></div>
      <div class="reminder-list-action"><button type="button" data-remove="${esc(entry.id)}" data-store="${entry.push ? "pickup-push" : "reminders"}"
        aria-label="${esc(cancelLabel + " · " + spot + " · " + when)}" aria-disabled="${!!busy}">${busy ? t("取消中…", "Cancelling…") : cancelLabel}</button><small role="status"></small></div></li>`;
  }
  function group(title, entries) {
    return entries.length ? `<section><h2>${title}</h2><ul>${entries.map(row).join("")}</ul></section>` : "";
  }
  function draw() {
    const before = [...list.querySelectorAll("[data-remove]")];
    const index = before.indexOf(document.activeElement);
    const {once, weekly} = savedReminders();
    list.innerHTML = group(t("單次提醒", "One-time reminders"), once) + group(t("每週提醒", "Weekly reminders"), weekly)
      || `<p>${t("目前沒有收運提醒。", "No pickup reminders are set.")}</p>`;
    if (index >= 0) {
      const buttons = [...list.querySelectorAll("[data-remove]")];
      const same = buttons.find(button => button.dataset.remove === before[index].dataset.remove && button.dataset.store === before[index].dataset.store);
      (same || buttons[Math.min(index, buttons.length - 1)] || container.querySelector("a")).focus({preventScroll: true});
    }
    clearTimeout(expiryTimer);
    if (once.length) expiryTimer = setTimeout(draw, Math.min(2147483647, Math.max(1, once[0].pickup - Date.now())));
  }
  async function cancel(event) {
    const button = event.target.closest("[data-remove]");
    if (!button || button.getAttribute("aria-disabled") === "true") return;
    const {store, remove: id} = button.dataset;
    const all = readLocal(store, {});
    const entry = all[id];
    if (!entry) return draw();
    status.textContent = "";
    let error = "";
    try {
      if (store === "pickup-push") {
        cancelling.add(entry.token);
        button.setAttribute("aria-disabled", "true");
        button.textContent = t("取消中…", "Cancelling…");
        await cancelPushReminder(entry.token);
      } else {
        delete all[id];
        saveLocal(store, all);
        if (Object.hasOwn(readLocal(store, {}), id)) throw Error("Tracker reminder is still saved");
      }
      status.textContent = t("已取消提醒。", "Reminder cancelled.");
    } catch {
      error = t("無法取消提醒，請再試一次。", "Could not cancel the reminder. Try again.");
    } finally {
      cancelling.delete(entry.token);
      container.dispatchEvent(new Event("refresh"));
    }
    if (error) {
      const retry = list.querySelector(`[data-store="${store}"][data-remove="${CSS.escape(id)}"]`);
      (retry?.nextElementSibling || status).textContent = error;
    }
  }
  container.addEventListener("refresh", draw);
  list.addEventListener("click", cancel);
  draw();
  return () => {
    clearTimeout(expiryTimer);
    list.removeEventListener("click", cancel);
    container.removeEventListener("refresh", draw);
  };
}
