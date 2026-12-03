import { esc, readLocal, saveLocal, state, t, weekday, weekdayLabel } from "./common.js";

import { wasteLabel } from "./waste-types.js";

const choices = [5, 10, 15, 30];
const expanded = new Set();
const selectedVisits = new Map();
const drafts = new Map();
const repeatDrafts = new Map();
const pending = new Set();
const feedback = new Map();
let keyRequest;
let serviceUnavailable = false;

function pushKey() {
  if (!keyRequest) keyRequest = fetch("./api/reminders/key", {cache: "no-store"})
    .then(async response => {
      if (!response.ok) throw Error();
      const {key} = await response.json();
      if (!key) throw Error();
      serviceUnavailable = false;
      return Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    }).catch(() => { keyRequest = null; serviceUnavailable = true; return null; });
  return keyRequest;
}

function records() {
  const entries = readLocal("pickup-push", {});
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry.weekly && entry.pickup * 1000 <= Date.now()) delete entries[key];
  }
  return entries;
}

export function visitReminder(v, date) {
  const pickup = Date.parse(date + "T" + v.time + ":00+08:00") / 1000;
  const id = JSON.stringify([v.area.id, v.kind, v.row.id, pickup]);
  const rule = {area: v.area.id, kind: v.kind, stop: v.row.id};
  const day = weekday(date);
  const weeklyId = JSON.stringify([rule.area, rule.kind, rule.stop, day, v.time]);
  return {id, weeklyId, rule, day, pickup, time: v.time, streams: v.streams, spot: v.row.addr || v.row.operator || v.row.route || v.row.id};
}

function savedFor(visit, all = records()) {
  return all[visit.weeklyId] ?? all[visit.id];
}

function availableMinutes(visit) {
  return Math.ceil((visit.pickup - Date.now() / 1000) / 60) - 1;
}

function selection(panel) {
  const days = panel.week();
  const visits = days.flatMap(day => day.visits);
  const preferred = selectedVisits.get(panel.id) || panel.id;
  const visit = visits.find(v => v.id === preferred && availableMinutes(v) >= 0)
    || visits.find(v => availableMinutes(v) >= 0);
  return {days, visit};
}

function scheduleRows(days, visit, group) {
  return days.map(day => {
    const label = t("週", "") + weekdayLabel(weekday(day.date)) + " " + day.date.slice(5);
    const options = day.visits.map(v => {
      const allowed = availableMinutes(v) >= 0;
      return `<label><input type="radio" name="${esc(group)}" data-call value="${esc(v.id)}"
        ${v.id === visit?.id ? "checked" : ""} ${allowed ? "" : "disabled"}>
        <span>${esc(v.time)} · ${v.streams.map(s => wasteLabel(s)).join(" · ") || t("收運類別待確認", "Materials unconfirmed")}</span></label>`;
    }).join("");
    const empty = day.uncertain ? t("班次待確認", "Pickup unconfirmed") : t("無排定收運", "No scheduled pickup");
    return `<div class="reminder-day"><strong>${esc(label)}</strong><div>${options ||
      `<label><input type="radio" disabled> ${empty}</label>`}</div></div>`;
  }).join("");
}

export function reminderControl(panel) {
  const open = expanded.has(panel.id);
  let settings = "";
  if (open) {
    const {days, visit} = selection(panel);
    const saved = visit && savedFor(visit);
    const weekly = visit && (repeatDrafts.get(visit.id) ?? !!saved?.weekly);
    const max = visit ? availableMinutes(visit) : 0;
    const minutes = visit ? drafts.get(visit.id) ?? saved?.minutes ?? Math.min(5, max) : "";
    const busy = pending.has(panel.id);
    const editable = visit && !busy;
    settings = `<fieldset ${busy ? "disabled" : ""}><legend>${t("選擇收運班次", "Choose a pickup")}</legend>
      ${scheduleRows(days, visit, panel.id)}</fieldset>
      ${visit ? `<div class="reminder-advance">
      <label><input type="checkbox" data-weekly ${weekly ? "checked" : ""} ${busy ? "disabled" : ""}>
        ${t("每週" + weekdayLabel(visit.day) + "提醒", "Repeat every " + ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][visit.day - 1])}</label>
      <label>${t("提前分鐘數", "Minutes before pickup")}
        <input type="number" data-lead min="0" max="${max}" step="1" required value="${esc(minutes)}" ${busy ? "disabled" : ""}></label>
      <div class="reminder-presets">${choices.map(m => `<button type="button" data-preset="${m}" ${!editable || m > max ? "disabled" : ""}>${m} ${t("分", "min")}</button>`).join("")}</div>
      <button type="button" data-enable ${!editable || minutes === "" || !Number.isInteger(+minutes) || +minutes < 0 || +minutes > max || (saved?.minutes === +minutes && weekly === !!saved.weekly) ? "disabled" : ""}>${saved?.minutes != null ? t("更新提醒", "Update reminder") : t("啟用通知", "Enable notification")}</button>
      ${saved?.minutes != null ? `<button type="button" data-cancel ${busy ? "disabled" : ""}>${t("取消提醒", "Cancel reminder")}</button>` : ""}
      <small role="status">${esc(feedback.get(visit.id) || (saved?.minutes != null ? (saved.weekly ? t("已設定每週提醒", "Weekly reminder set") : t("已設定此班次的通知", "Notification set for this pickup")) : ""))}</small></div>` : ""}`;
  }
  return `<div class="pickup-reminder" data-reminder-id="${esc(panel.id)}"><button type="button" data-settings aria-expanded="${open}">${t("收運通知設定", "Pickup notification settings")}</button>${settings}</div>`;
}

async function post(path, data) {
  const response = await fetch("./api/reminders" + path, {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
  });
  if (response.status === 409) throw Error(t("提醒時間已過，請重新選擇。", "That reminder time has passed. Choose a shorter lead time."));
  if (!response.ok) throw Error(t("無法儲存變更，請再試一次。", "Could not save the change. Try again."));
}

export function bindReminders(output, visits) {
  const supported = typeof Notification !== "undefined" && "PushManager" in window && "serviceWorker" in navigator;
  if (supported) void pushKey();
  const panelFor = el => visits.get(el.closest("[data-reminder-id]")?.dataset.reminderId);
  function redraw(control, panel, focus) {
    const template = document.createElement("template");
    template.innerHTML = reminderControl(panel);
    const replacement = template.content.firstElementChild;
    control.replaceWith(replacement);
    if (focus) replacement.querySelector(focus)?.focus();
  }
  function updateLead(input) {
    const panel = panelFor(input);
    const {visit} = selection(panel);
    if (!visit) return;
    drafts.set(visit.id, input.value);
    input.max = availableMinutes(visit);
    input.closest("[data-reminder-id]").querySelector("[data-enable]").disabled =
      !input.validity.valid || (savedFor(visit)?.minutes === input.valueAsNumber &&
        !!savedFor(visit)?.weekly === input.closest("[data-reminder-id]").querySelector("[data-weekly]").checked);
  }
  output.oninput = event => {
    if (event.target.matches("[data-lead]")) updateLead(event.target);
  };
  output.onchange = event => {
    if (event.target.matches("[data-weekly]")) {
      const control = event.target.closest("[data-reminder-id]");
      const {visit} = selection(panelFor(event.target));
      if (visit) repeatDrafts.set(visit.id, event.target.checked);
      updateLead(control.querySelector("[data-lead]"));
      return;
    }
    if (!event.target.matches("[data-call]")) return;
    const panel = panelFor(event.target);
    selectedVisits.set(panel.id, event.target.value);
    redraw(event.target.closest("[data-reminder-id]"), panel, "[data-call]:checked");
  };
  output.onclick = async event => {
    const button = event.target.closest("[data-reminder-id] button");
    if (!button) return;
    const control = button.closest("[data-reminder-id]");
    const panel = panelFor(button);
    if (!panel || pending.has(panel.id)) return;
    if (button.hasAttribute("data-settings")) {
      if (expanded.has(panel.id)) expanded.delete(panel.id);
      else expanded.add(panel.id);
      redraw(control, panel, "[data-settings]");
      return;
    }
    const input = control.querySelector("[data-lead]");
    if (button.hasAttribute("data-preset")) {
      input.value = button.dataset.preset;
      updateLead(input);
      return;
    }
    const {visit} = selection(panel);
    if (!visit || control.querySelector("[data-call]:checked")?.value !== visit.id) {
      redraw(control, panel, "[data-call]:checked");
      return;
    }
    const id = visit.id;
    const minutes = input.valueAsNumber;
    const weekly = control.querySelector("[data-weekly]").checked;
    const storageId = weekly ? visit.weeklyId : id;
    if (button.hasAttribute("data-enable") && (!input.reportValidity() || minutes > availableMinutes(visit))) return;
    pending.add(panel.id);
    control.querySelectorAll("button, input").forEach(el => { el.disabled = true; });
    try {
      const entry = savedFor(visit);
      if (button.hasAttribute("data-cancel")) {
        await post("/cancel", {token: entry.token});
        const all = records();
        delete all[id];
        delete all[visit.weeklyId];
        repeatDrafts.delete(id);
        saveLocal("pickup-push", all);
        feedback.set(id, t("已取消提醒。", "Reminder cancelled."));
      } else {
        if (!supported) throw Error(t("此瀏覽器無法推播。iPhone 或 iPad 請從主畫面開啟本站。", "Push is unavailable here. On iPhone or iPad, open this app from the Home Screen."));
        const unavailable = t("目前無法連線至推播服務。", "The push service is unavailable.");
        if (serviceUnavailable) {
          void pushKey();
          throw Error(unavailable);
        }
        const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
        if (permission !== "granted") throw Error(t("請在瀏覽器設定允許本站傳送通知。", "Allow notifications for this site in browser settings."));
        const key = await pushKey();
        if (!key) throw Error(unavailable);
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg?.active) throw Error(t("請重新載入後再試一次。", "Reload the page and try again."));
        const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
        const token = entry?.token || crypto.randomUUID().replaceAll("-", "");
        const all = records();
        const detail = {token, pickup: visit.pickup, weekly, day: visit.day, time: visit.time, spot: visit.spot};
        if (!entry) {
          all[storageId] = detail;
          saveLocal("pickup-push", all);
        }
        if (savedFor(visit)?.token !== token) throw Error(t("請允許本站儲存提醒設定。", "Allow site storage to save this reminder."));
        await post("", {token, subscription: sub, pickup: visit.pickup, minutes, spot: visit.spot,
          english: state.lang === "en", weekly: weekly ? visit.rule : null});
        const updated = records();
        delete updated[visit.weeklyId];
        delete updated[id];
        updated[storageId] = {...detail, minutes};
        saveLocal("pickup-push", updated);
        feedback.delete(id);
      }
    } catch (err) {
      feedback.set(id, err.message || t("無法設定提醒。", "Could not set the reminder."));
    } finally {
      pending.delete(panel.id);
      document.getElementById("home-weekly-reminders")?.dispatchEvent(new Event("refresh"));
      const current = [...output.querySelectorAll("[data-reminder-id]")].find(el => el.dataset.reminderId === panel.id);
      if (current) redraw(current, panel, "[data-call]:checked");
    }
  };
}

export function bindWeeklyList(container, onCancel) {
  function draw() {
    const entries = Object.entries(records()).filter(([, r]) => r.weekly && r.minutes != null);
    container.hidden = !entries.length;
    container.innerHTML = entries.length ? `<h2>${t("每週收運提醒", "Weekly pickup reminders")}</h2><ul>${entries.map(([id,r]) =>
      `<li>${esc(t("週", "") + weekdayLabel(r.day))} ${esc(r.time)} · ${esc(r.spot)} · ${t(`提前 ${r.minutes} 分鐘`, `${r.minutes} min before`)}
        <button type="button" data-remove="${esc(id)}">${t("取消每週提醒", "Cancel weekly reminder")}</button><small role="status"></small></li>`
    ).join("")}</ul>` : "";
  }
  container.addEventListener("refresh", draw);
  container.onclick = async event => {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    const id = button.dataset.remove;
    const entry = records()[id];
    if (!entry) return draw();
    button.disabled = true;
    try {
      await post("/cancel", {token: entry.token});
      const all = records();
      delete all[id];
      saveLocal("pickup-push", all);
      onCancel();
    } catch (err) {
      button.disabled = false;
      button.nextElementSibling.textContent = err.message;
    }
  };
  draw();
}
