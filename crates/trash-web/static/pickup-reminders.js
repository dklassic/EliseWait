import { esc, icon, readLocal, saveLocal, state, streamName, t, today, weekday, weekdayLabel } from "./common.js";

import { wasteLabel } from "./waste-types.js";

const choices = [5, 10, 15, 30];
const pending = new Set();
const boundPanels = new WeakMap();
const weekSeconds = 7 * 86400;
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

export function pickupReminders() {
  const entries = readLocal("pickup-push", {});
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || (!entry.weekly && entry.pickup * 1000 <= Date.now())) delete entries[key];
  }
  return entries;
}

export function visitReminder(v, date) {
  const pickup = Date.parse(date + "T" + v.time + ":00+08:00") / 1000;
  const id = JSON.stringify([v.area.id, v.kind, v.row.id, pickup]);
  const rule = {area: v.area.id, kind: v.kind, stop: v.row.id};
  const day = weekday(date);
  const weeklyId = JSON.stringify([rule.area, rule.kind, rule.stop, day, v.time]);
  return {id, weeklyId, rule, date, day, pickup, time: v.time, streams: v.streams,
    route: [v.row.route, v.row.run].filter(Boolean).join(" · "), spot: v.row.addr || v.row.operator || v.row.route || v.row.id};
}

// Only confirmed settings and requests in flight are shared. Home redraws keep
// their own editor, while tracking a pickup starts from that specific visit.
export function reminderPanel(v, date, week, editors) {
  const panel = visitReminder(v, date);
  panel.week = week;
  panel.editor = editors?.get(panel.id) ?? {drafts: new Map(), feedback: new Map()};
  editors?.set(panel.id, panel.editor);
  return panel;
}

function savedFor(visit, all = pickupReminders()) {
  return all[visit.weeklyId] ?? all[visit.id];
}

function availableMinutes(visit) {
  return Math.ceil((visit.pickup - Date.now() / 1000) / 60) - 1;
}

export function reminderOpensAt(visit) {
  return visit.pickup - weekSeconds;
}

function reminderTime(seconds) {
  const due = new Date(seconds * 1000);
  const formatted = new Intl.DateTimeFormat(state.lang === "en" ? "en-GB" : state.lang, {
    timeZone: "Asia/Taipei", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(due);
  return `<time datetime="${due.toISOString()}">${esc(formatted)}</time> <span>${t("（台灣時間）", "(Taiwan time)")}</span>`;
}

export function reminderWindowNote(visit) {
  return t("收運前七天內可設定推播通知。開放時間", "Device reminders open seven days before pickup") +
    " · " + reminderTime(reminderOpensAt(visit));
}

function selection(panel) {
  const days = panel.week();
  const visits = days.flatMap(day => day.visits);
  const preferred = panel.editor.selected || panel.id;
  const visit = visits.find(v => v.id === preferred && availableMinutes(v) >= 0)
    || (!panel.tracked && !panel.editor.selected ? visits.find(v => availableMinutes(v) >= 0) : undefined);
  return {days, visit};
}

function summaryVisit(panel) {
  return panel.editor.selected ? selection(panel).visit || panel : panel;
}

function dayPicker(days, visit, group) {
  const current = today();
  const headings = t([..."一二三四五六日"], ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  const columns = days.map(day => ({
    day,
    number: weekday(day.date),
    streams: new Set(day.visits.flatMap(v => v.streams).map(s => s === "garbage" ? "general" : s)),
  })).sort((a, b) => a.number - b.number);
  const rows = ["general", "food", "recycling"].filter(s => columns.some(column => column.streams.has(s)));
  const tiles = columns.map(({day, number, streams}) => {
    const available = day.visits.some(v => availableMinutes(v) >= 0);
    const dayText = headings[number - 1];
    let status;
    if (day.visits.length) {
      status = available ? [...streams].map(streamName).join(" · ") || t("收運類別待確認", "Materials unconfirmed")
        : t("班次已過", "Pickups have passed");
    } else {
      status = day.uncertain ? t("班次待確認", "Pickup unconfirmed") : t("無排定收運", "No scheduled pickup");
    }
    const unknown = !streams.size && (day.visits.length > 0 || day.uncertain);
    const marks = unknown ? icon("unconfirmed") : rows.map(s => streams.has(s)
      ? `<span data-waste-type="${s}">${icon(s)}</span>` : "<span></span>").join("");
    const label = [day.date, t("週", "") + dayText, day.date === current && t("今天", "Today"), status].filter(Boolean).join(" · ");
    return `<label class="reminder-day" title="${esc(status)}">
      <input type="radio" data-day value="${day.date}" name="day-${group}" aria-label="${esc(label)}"
        ${day.date === visit?.date ? "checked" : ""} ${available ? "" : "disabled"}>
      <span class="reminder-day-tile" aria-hidden="true"><strong>${dayText}</strong>
        <span class="reminder-streams">${marks}</span></span></label>`;
  });
  return `<div class="reminder-days">${tiles.join("")}</div>`;
}

function pickupTimes(day, visit, panel) {
  return day.visits.map(v => {
    const sameTime = day.visits.some(other => other.id !== v.id && other.time === v.time);
    const detail = [v.spot !== panel.spot && v.spot, sameTime && v.route].filter(Boolean).join(" · ");
    return `<label class="reminder-call"><input type="radio" name="call-${esc(panel.id)}" data-call value="${esc(v.id)}"
      ${v.id === visit.id ? "checked" : ""} ${availableMinutes(v) < 0 ? "disabled" : ""}>
      <span class="reminder-call-detail"><strong>${esc(v.time)}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}
      <span class="reminder-materials">${v.streams.map(s => wasteLabel(s)).join(" ") || t("收運類別待確認", "Materials unconfirmed")}</span></span></label>`;
  }).join("");
}

function leadSettings(visit, value, weekly, saved) {
  const max = availableMinutes(visit);
  const minutes = Number(value);
  const valid = value !== "" && Number.isInteger(minutes) && minutes >= 0 && minutes <= max;
  const changed = minutes !== saved?.minutes || weekly !== !!saved?.weekly;
  const open = reminderOpensAt(visit) * 1000 <= Date.now();
  let preview;
  if (!open) {
    preview = reminderWindowNote(visit);
  } else if (valid) {
    preview = (weekly ? t("下次提醒", "Next reminder") : t("提醒時間", "Reminder time")) +
      " · " + reminderTime(visit.pickup - minutes * 60);
  } else {
    preview = t(`請輸入 0 至 ${max} 的整數分鐘數。`, `Enter a whole number from 0 to ${max} minutes.`);
  }
  return {max, valid, minutes, canSave: valid && changed && open, preview};
}

export function reminderControl(panel) {
  const {open = false, drafts, feedback} = panel.editor;
  const {days, visit} = open ? selection(panel) : {visit: summaryVisit(panel)};
  const saved = visit && savedFor(visit);
  const busy = pending.has(panel.id) || pending.has(visit?.id);
  const disabled = busy ? "disabled" : "";
  const confirmed = saved?.minutes != null;
  const status = confirmed ? (saved.weekly ? t("已設定每週提醒", "Weekly reminder set") : t("已設定單次提醒", "One-time reminder set")) : "";
  const cancel = confirmed ? `<button type="button" data-cancel value="${esc(visit.id)}" ${disabled}>${t("取消提醒", "Cancel reminder")}</button>` : "";
  let settings = "";
  if (open) {
    const draft = visit && drafts.get(visit.id);
    const weekly = draft?.weekly ?? !!saved?.weekly;
    const group = esc(panel.id);
    settings = `<div class="reminder-editor"><fieldset class="reminder-schedule" ${disabled}><legend>${t("收運日", "Pickup day")}</legend>
      ${dayPicker(days, visit, group)}</fieldset>`;
    if (visit) {
      const value = draft?.minutes ?? saved?.minutes ?? Math.min(5, availableMinutes(visit));
      const lead = leadSettings(visit, value, weekly, saved);
      const leadLabel = t("收運前幾分鐘提醒", "Minutes before pickup");
      const repeatLabel = t("每週" + weekdayLabel(visit.day), "Every " +
        new Intl.DateTimeFormat("en", {timeZone: "Asia/Taipei", weekday: "long"}).format(visit.pickup * 1000));
      settings += `<fieldset class="reminder-visits" ${disabled}><legend>${t("收運時段", "Pickup time")}</legend>
        <div class="reminder-calls">${pickupTimes(days.find(day => day.date === visit.date), visit, panel)}</div></fieldset>
        <fieldset class="reminder-frequency" ${disabled}><legend>${t("提醒頻率", "Frequency")}</legend><div class="reminder-modes">
          <label><input type="radio" name="repeat-${group}" data-once ${weekly ? "" : "checked"}><span>${t("單次提醒", "One time")}</span></label>
          <label><input type="radio" name="repeat-${group}" data-weekly ${weekly ? "checked" : ""}><span>${repeatLabel}</span></label>
        </div></fieldset>
        <fieldset class="reminder-advance" ${disabled}><legend>${leadLabel}</legend>
          <div class="reminder-stepper"><button type="button" data-step="-1" aria-label="${t("減少一分鐘", "Decrease by one minute")}" ${!lead.valid || lead.minutes <= 0 ? "disabled" : ""}>−</button>
            <input type="number" inputmode="numeric" data-lead aria-label="${leadLabel}" min="0" max="${lead.max}" step="1" required value="${esc(value)}">
            <button type="button" data-step="1" aria-label="${t("增加一分鐘", "Increase by one minute")}" ${!lead.valid || lead.minutes >= lead.max ? "disabled" : ""}>+</button></div>
          <div class="reminder-presets">${choices.map(m => `<button type="button" data-preset="${m}" aria-label="${m} ${t("分鐘", "minutes")}" aria-pressed="${lead.valid && lead.minutes === m}" ${m > lead.max ? "disabled" : ""}>${m}</button>`).join("")}</div>
        </fieldset><div class="reminder-actions"><p data-preview aria-live="polite">${lead.preview}</p>
          <button type="button" class="primary" data-enable ${busy || !lead.canSave ? "disabled" : ""}>${icon("bell")} ${saved?.minutes != null ? t("更新提醒", "Update reminder") : t("設定提醒通知", "Set reminder")}</button>
          ${cancel}
          <small role="status">${esc(feedback.get(visit.id) || status)}</small></div>`;
    } else {
      settings += `<p>${t("無法為此班次設定提醒。請選擇其他可用的班次。", "This pickup is unavailable for reminders. Choose another available pickup.")}</p>`;
    }
    settings += "</div>";
  }
  const action = confirmed ? t("編輯提醒", "Edit reminder") : t("設定提醒", "Set reminder");
  let summary = "";
  if (!open && confirmed) {
    let alert = visit.pickup - saved.minutes * 60;
    if (saved.weekly && alert <= Date.now() / 1000) alert += weekSeconds;
    summary = `<p class="reminder-confirmed" role="status">${status} · ${esc(visit.spot)}<br>${reminderTime(alert)}</p>`;
  }
  const note = !open && feedback.get(visit.id);
  return `<div class="pickup-reminder" data-reminder-id="${esc(panel.id)}">${summary}
    <button type="button" data-settings aria-expanded="${open}" ${disabled}>${icon("bell")} ${action}</button>
    ${open ? settings : cancel}${note ? `<p role="status">${esc(note)}</p>` : ""}</div>`;
}

// The nearby list redraws at each minute boundary. Reconnect focus to the same
// field if its stop remains visible, including the selected option in a radio group.
export function rememberReminderFocus(output) {
  const field = document.activeElement;
  const panel = field?.closest("[data-reminder-id]");
  if (!panel || !output.contains(panel)) return;
  const attribute = field.getAttributeNames().find(name => name.startsWith("data-"));
  if (!attribute) return;
  const selector = `[${attribute}="${CSS.escape(field.getAttribute(attribute))}"]` +
    (field.type === "radio" ? ":checked" : "");
  return () => {
    const updated = output.querySelector(`[data-reminder-id="${CSS.escape(panel.dataset.reminderId)}"]`);
    const target = updated?.querySelector(selector + ":enabled") || updated?.querySelector("[data-settings]:enabled");
    target?.focus({preventScroll: true});
  };
}

async function post(path, data) {
  const response = await fetch("./api/reminders" + path, {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
  });
  if (response.status === 409) throw Error(t("提醒時間已過，請重新選擇。", "That reminder time has passed. Choose a shorter lead time."));
  if (!response.ok) throw Error(t("無法儲存變更，請再試一次。", "Could not save the change. Try again."));
}

export function schedulePushReminder(token, subscription, visit, minutes, weekly) {
  return post("", {token, subscription, pickup: visit.pickup, minutes, spot: visit.spot,
    english: state.lang === "en", weekly: weekly ? visit.rule : null});
}

export async function cancelPushReminder(token) {
  await post("/cancel", {token});
  const all = pickupReminders();
  for (const [id, entry] of Object.entries(all)) {
    if (entry.token === token) delete all[id];
  }
  saveLocal("pickup-push", all);
  if (Object.values(pickupReminders()).some(entry => entry.token === token))
    throw Error(t("無法更新此瀏覽器儲存的提醒。", "Could not update this browser’s saved reminders."));
}

function supportsPush() {
  return typeof Notification !== "undefined" && "PushManager" in window && "serviceWorker" in navigator;
}

export async function reminderSubscription() {
  if (!supportsPush()) throw Error(t("此瀏覽器無法推播。iPhone 或 iPad 請從主畫面開啟本站。", "Push is unavailable here. On iPhone or iPad, open this app from the Home Screen."));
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
  return await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
}

export function bindReminders(output, visits) {
  if (supportsPush()) void pushKey();
  for (const control of output.querySelectorAll("[data-reminder-id]"))
    boundPanels.set(control, visits.get(control.dataset.reminderId));
  const panelFor = el => boundPanels.get(el.closest("[data-reminder-id]"));
  function redraw(control, panel, focus) {
    const template = document.createElement("template");
    template.innerHTML = reminderControl(panel);
    const replacement = template.content.firstElementChild;
    boundPanels.set(replacement, panel);
    control.replaceWith(replacement);
    if (focus) replacement.querySelector(focus)?.focus();
  }
  function updateLead(input) {
    const control = input.closest("[data-reminder-id]");
    const panel = panelFor(control);
    const {visit} = selection(panel);
    if (!visit || control.querySelector("[data-call]:checked")?.value !== visit.id) {
      redraw(control, panel, "[data-day]:checked");
      return;
    }
    const weekly = control.querySelector("[data-weekly]").checked;
    const lead = leadSettings(visit, input.value, weekly, savedFor(visit));
    panel.editor.drafts.set(visit.id, {minutes: input.value, weekly});
    input.max = lead.max;
    control.querySelector("[data-enable]").disabled = !lead.canSave;
    control.querySelector('[data-step="-1"]').disabled = !lead.valid || lead.minutes <= 0;
    control.querySelector('[data-step="1"]').disabled = !lead.valid || lead.minutes >= lead.max;
    for (const button of control.querySelectorAll("[data-preset]")) {
      const preset = Number(button.dataset.preset);
      button.disabled = preset > lead.max;
      button.setAttribute("aria-pressed", lead.valid && lead.minutes === preset);
    }
    control.querySelector("[data-preview]").innerHTML = lead.preview;
  }
  output.oninput = event => {
    if (event.target.matches("[data-lead]")) updateLead(event.target);
  };
  output.onchange = event => {
    const control = event.target.closest("[data-reminder-id]");
    if (!control) return;
    if (event.target.matches("[data-weekly], [data-once]")) {
      updateLead(control.querySelector("[data-lead]"));
      return;
    }
    const panel = panelFor(control);
    if (event.target.matches("[data-day]")) {
      const day = panel.week().find(day => day.date === event.target.value);
      const next = day?.visits.find(visit => visit.id === panel.id && availableMinutes(visit) >= 0)
        || day?.visits.find(visit => availableMinutes(visit) >= 0);
      if (next) panel.editor.selected = next.id;
      redraw(control, panel, "[data-day]:checked");
    } else if (event.target.matches("[data-call]")) {
      panel.editor.selected = event.target.value;
      redraw(control, panel, "[data-call]:checked");
    }
  };
  output.onclick = async event => {
    const button = event.target.closest("[data-reminder-id] button");
    if (!button) return;
    const control = button.closest("[data-reminder-id]");
    const panel = panelFor(button);
    if (!panel || pending.has(panel.id)) return;
    const {editor} = panel;
    const {feedback} = editor;
    if (button.hasAttribute("data-settings")) {
      editor.open = !editor.open;
      redraw(control, panel, "[data-settings]");
      return;
    }
    const input = control.querySelector("[data-lead]");
    if (button.hasAttribute("data-preset")) {
      input.value = button.dataset.preset;
      updateLead(input);
      return;
    }
    if (button.hasAttribute("data-step")) {
      input.stepUp(Number(button.dataset.step));
      updateLead(input);
      return;
    }
    const cancelling = button.hasAttribute("data-cancel");
    const visit = input ? selection(panel).visit : summaryVisit(panel);
    const target = cancelling ? button.value : control.querySelector("[data-call]:checked")?.value;
    if (!visit || target !== visit.id) {
      redraw(control, panel, "[data-settings]");
      return;
    }
    const id = visit.id;
    if (pending.has(id)) return;
    if (!cancelling) {
      updateLead(input);
      if (button.disabled || !input.reportValidity()) return;
    }
    pending.add(panel.id);
    pending.add(id);
    control.querySelectorAll("button, input").forEach(el => { el.disabled = true; });
    try {
      const entry = savedFor(visit);
      if (cancelling) {
        if (entry) await cancelPushReminder(entry.token);
        feedback.set(id, t("已取消提醒。", "Reminder cancelled."));
      } else {
        const minutes = input.valueAsNumber;
        const weekly = control.querySelector("[data-weekly]").checked;
        const storageId = weekly ? visit.weeklyId : id;
        const sub = await reminderSubscription();
        const token = entry?.token || crypto.randomUUID().replaceAll("-", "");
        const all = pickupReminders();
        const detail = {token, pickup: visit.pickup, weekly, day: visit.day, time: visit.time, spot: visit.spot};
        if (!entry) {
          all[storageId] = detail;
          saveLocal("pickup-push", all);
        }
        if (savedFor(visit)?.token !== token) throw Error(t("請允許本站儲存提醒設定。", "Allow site storage to save this reminder."));
        await schedulePushReminder(token, sub, visit, minutes, weekly);
        const updated = pickupReminders();
        delete updated[visit.weeklyId];
        delete updated[id];
        updated[storageId] = {...detail, minutes};
        saveLocal("pickup-push", updated);
        const saved = pickupReminders()[storageId];
        if (saved?.token !== token || saved.minutes !== minutes)
          throw Error(t("無法更新此瀏覽器儲存的提醒。", "Could not update this browser’s saved reminders."));
        feedback.delete(id);
      }
      editor.open = false;
      editor.drafts.delete(id);
    } catch (err) {
      feedback.set(id, err.message || t("無法設定提醒。", "Could not set the reminder."));
    } finally {
      pending.delete(panel.id);
      pending.delete(id);
      document.getElementById("reminders-page")?.dispatchEvent(new Event("refresh"));
      // Another row or a newly opened detail may show this visit while the
      // permission prompt is still open. Keep all of its controls in sync.
      for (const current of document.querySelectorAll("[data-reminder-id]")) {
        const bound = boundPanels.get(current);
        if (!bound || (bound.id !== panel.id && bound.id !== id && bound.editor.selected !== id)) continue;
        const focus = bound.editor === editor && output.contains(current) &&
          (document.activeElement === document.body || current.contains(document.activeElement));
        redraw(current, bound, focus ? (bound.editor.open ? "[data-call]:checked" : "[data-settings]") : "");
      }
    }
  };
}
