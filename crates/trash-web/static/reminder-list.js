import { areaName, esc, readLocal, route, saveLocal, state, t, weekdayLabel } from "./common.js";
import { cancelPushReminder, pickupReminders, reminderSubscription, schedulePushReminder } from "./pickup-reminders.js";
import { trackerPickupTime } from "./stop-schedules.js";

const cancelling = new Set();
const updating = new Set();
const week = 7 * 86400;

function nextPickup(entry) {
  const elapsed = Date.now() / 1000 - entry.pickup;
  return entry.weekly && elapsed >= 0 ? entry.pickup + (1 + Math.floor(elapsed / week)) * week : entry.pickup;
}

async function updatePush(id, entry, minutes, weekly) {
  const [area, kind, stop] = JSON.parse(id);
  const pickup = nextPickup(entry);
  const target = JSON.stringify(weekly ? [area, kind, stop, entry.day, entry.time] : [area, kind, stop, pickup]);
  const subscription = await reminderSubscription();
  const current = pickupReminders();
  if (current[id]?.token !== entry.token || (current[target] && current[target].token !== entry.token))
    throw Error(t("提醒已變更，請重新開啟設定。", "The reminder has changed. Reopen its settings."));
  await schedulePushReminder(entry.token, subscription, {...entry, pickup, rule: {area, kind, stop}}, minutes, weekly);
  const updated = pickupReminders();
  if (updated[id]?.token === entry.token) delete updated[id];
  updated[target] = {...entry, minutes, weekly, pickup};
  saveLocal("pickup-push", updated);
  return target;
}

function savedReminders() {
  const once = [], weekly = [];
  for (const [id, entry] of Object.entries(pickupReminders())) {
    // A push token is reserved locally before the scheduling request is confirmed.
    if (entry.minutes == null) continue;
    let area;
    try { [area] = JSON.parse(id); } catch { /* A saved reminder can still be cancelled without an area. */ }
    const row = {...entry, id, area, pickup: nextPickup(entry) * 1000, push: true};
    (entry.weekly ? weekly : once).push(row);
  }
  for (const [id, entry] of Object.entries(readLocal("reminders", {}))) {
    if (!entry) continue;
    const pickup = trackerPickupTime(entry.date, entry.time);
    if (pickup > Date.now()) once.push({...entry, id, pickup, minutes: entry.minutes ?? 5, spot: entry.spot || entry.stop});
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
  let editor;
  function editForm(entry) {
    const label = t("收運前幾分鐘提醒", "Minutes before pickup");
    const max = Math.ceil((entry.pickup - Date.now()) / 60000) - 1;
    return `<form class="reminder-edit-form"><fieldset ${updating.has(entry.token) ? "disabled" : ""}><legend>${t("編輯提醒", "Edit reminder")}</legend>
      <label>${label}<input name="minutes" type="number" required min="0" max="${max}" step="1" value="${esc(editor.minutes)}"></label>
      ${entry.push ? `<label><input name="weekly" type="checkbox" ${editor.weekly ? "checked" : ""}>${t("每週重複", "Repeat weekly")}</label>` : ""}
      <button type="submit">${t("儲存變更", "Save changes")}</button>
      <button type="button" data-close>${t("關閉", "Close")}</button></fieldset></form>`;
  }

  function row(entry) {
    const spot = [municipalities.get(entry.area), entry.spot].filter(Boolean).join(" · ");
    const when = entry.weekly
      ? t("每週" + weekdayLabel(entry.day), "Every " + weekday.format(entry.pickup)) + " " + entry.time
      : dateTime.format(entry.pickup);
    const channel = entry.push ? t("推播通知", "Push notification") : t("頁內提醒（需保持此分頁在前景）", "In-page alert · keep this tab visible");
    const lead = entry.minutes === 0 ? t("收運時提醒", "At pickup time") : t(`提前 ${entry.minutes} 分鐘`, `${entry.minutes} min before`);
    const cancelLabel = t("取消提醒", "Cancel reminder");
    const store = entry.push ? "pickup-push" : "reminders";
    const busy = entry.push && (cancelling.has(entry.token) || updating.has(entry.token));
    const open = editor?.id === entry.id && editor.store === store;
    return `<li><div><strong>${esc(spot)}</strong><p>${esc(when)}</p><small>${esc(lead)} · ${channel}</small></div>
      <div class="reminder-list-action"><button type="button" data-edit="${esc(entry.id)}" data-store="${store}" aria-expanded="${open}" ${busy ? "disabled" : ""}>${t("編輯提醒", "Edit reminder")}</button>
      <button type="button" data-remove="${esc(entry.id)}" data-store="${store}"
        aria-label="${esc(cancelLabel + " · " + spot + " · " + when)}" aria-disabled="${!!busy}">${cancelling.has(entry.token) ? t("取消中…", "Cancelling…") : cancelLabel}</button><small role="status"></small></div>${open ? editForm(entry) : ""}</li>`;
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
  function editButton(id, store) {
    return list.querySelector(`[data-edit="${CSS.escape(id)}"][data-store="${store}"]`);
  }
  function edit(event) {
    const button = event.target.closest("[data-edit], [data-close]");
    if (!button) return;
    const {edit: id, store} = button.closest("li").querySelector("[data-edit]").dataset;
    const entry = readLocal(store, {})[id];
    if (!entry) return draw();
    const closing = editor?.id === id && editor.store === store;
    editor = closing ? null : {id, store, minutes: entry.minutes ?? 5, weekly: !!entry.weekly};
    status.textContent = "";
    draw();
    (closing ? editButton(id, store) : list.querySelector('[name="minutes"]'))?.focus();
  }
  function changeDraft(event) {
    if (editor && event.target.name === "minutes") editor.minutes = event.target.value;
    if (editor && event.target.name === "weekly") editor.weekly = event.target.checked;
  }
  async function save(event) {
    event.preventDefault();
    const form = event.target;
    if (!editor || !form.reportValidity()) return;
    const {id, store} = editor;
    const all = readLocal(store, {});
    const entry = all[id];
    if (!entry || cancelling.has(entry.token) || updating.has(entry.token)) return;
    const minutes = form.elements.minutes.valueAsNumber;
    let target = id;
    try {
      if (store === "pickup-push") {
        updating.add(entry.token);
        const weekly = form.elements.weekly.checked;
        draw();
        target = await updatePush(id, entry, minutes, weekly);
      } else {
        saveLocal(store, {...all, [id]: {...entry, minutes}});
        document.dispatchEvent(new Event("tracker-alerts-changed"));
      }
      const saved = readLocal(store, {})[target];
      if (saved?.minutes !== minutes || (entry.token && saved.token !== entry.token))
        throw Error(t("無法儲存變更。", "Could not save changes."));
      if (editor?.id === id && editor.store === store) editor = null;
      status.textContent = t("已更新提醒。", "Reminder updated.");
    } catch (error) {
      status.textContent = error.message || t("無法儲存變更。", "Could not save changes.");
    } finally {
      updating.delete(entry.token);
      container.dispatchEvent(new Event("refresh"));
      if (list.isConnected && !container.hidden && !editor) editButton(target, store)?.focus();
    }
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
        editButton(id, store).disabled = true;
        button.setAttribute("aria-disabled", "true");
        button.textContent = t("取消中…", "Cancelling…");
        await cancelPushReminder(entry.token);
      } else {
        delete all[id];
        saveLocal(store, all);
        document.dispatchEvent(new Event("tracker-alerts-changed"));
        if (Object.hasOwn(readLocal(store, {}), id)) throw Error("Tracker reminder is still saved");
      }
      if (editor?.id === id && editor.store === store) editor = null;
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
  list.addEventListener("click", edit);
  list.addEventListener("input", changeDraft);
  list.addEventListener("submit", save);
  list.addEventListener("click", cancel);
  draw();
  return () => {
    clearTimeout(expiryTimer);
    list.removeEventListener("click", edit);
    list.removeEventListener("input", changeDraft);
    list.removeEventListener("submit", save);
    list.removeEventListener("click", cancel);
    container.removeEventListener("refresh", draw);
  };
}
