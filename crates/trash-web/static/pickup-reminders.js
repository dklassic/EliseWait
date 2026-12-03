import { esc, icon, readLocal, saveLocal, state, streamName, t, today, weekday, weekdayLabel } from "./common.js";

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
  return {id, weeklyId, rule, date, day, pickup, time: v.time, streams: v.streams,
    route: [v.row.route, v.row.run].filter(Boolean).join(" · "), spot: v.row.addr || v.row.operator || v.row.route || v.row.id};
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
  let preview;
  if (valid) {
    const due = new Date((visit.pickup - minutes * 60) * 1000);
    const formatted = new Intl.DateTimeFormat(state.lang === "en" ? "en-GB" : state.lang, {
      timeZone: "Asia/Taipei", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(due);
    preview = (weekly ? t("下次提醒", "Next reminder") : t("提醒時間", "Reminder time")) +
      ` · <time datetime="${due.toISOString()}">${esc(formatted)}</time> <span>${t("（台灣時間）", "(Taiwan time)")}</span>`;
  } else {
    preview = t(`請輸入 0 至 ${max} 的整數分鐘數。`, `Enter a whole number from 0 to ${max} minutes.`);
  }
  return {max, valid, minutes, canSave: valid && changed, preview};
}

export function reminderControl(panel) {
  const open = expanded.has(panel.id);
  let settings = "";
  if (open) {
    const {days, visit} = selection(panel);
    const saved = visit && savedFor(visit);
    const weekly = visit && (repeatDrafts.get(visit.id) ?? !!saved?.weekly);
    const busy = pending.has(panel.id);
    const disabled = busy ? "disabled" : "";
    const group = esc(panel.id);
    settings = `<div class="reminder-editor"><fieldset class="reminder-schedule" ${disabled}><legend>${t("收運日", "Pickup day")}</legend>
      ${dayPicker(days, visit, group)}</fieldset>`;
    if (visit) {
      const value = drafts.get(visit.id) ?? saved?.minutes ?? Math.min(5, availableMinutes(visit));
      const lead = leadSettings(visit, value, weekly, saved);
      const leadLabel = t("收運前幾分鐘提醒", "Minutes before pickup");
      const repeatLabel = t("每週" + weekdayLabel(visit.day), "Every " +
        new Intl.DateTimeFormat("en", {timeZone: "Asia/Taipei", weekday: "long"}).format(visit.pickup * 1000));
      const status = saved?.minutes != null ? (saved.weekly ? t("已設定每週提醒", "Weekly reminder set") : t("已設定單次提醒", "One-time reminder set")) : "";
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
          ${saved?.minutes != null ? `<button type="button" data-cancel ${disabled}>${t("取消提醒", "Cancel reminder")}</button>` : ""}
          <small role="status">${esc(feedback.get(visit.id) || status)}</small></div>`;
    } else {
      settings += `<p>${t("未來七天內沒有可設定提醒的已確認班次。", "No confirmed pickups remain in these seven days.")}</p>`;
    }
    settings += "</div>";
  }
  return `<div class="pickup-reminder" data-reminder-id="${esc(panel.id)}"><button type="button" data-settings aria-expanded="${open}">${icon("bell")} ${t("收運通知設定", "Pickup notification settings")}</button>${settings}</div>`;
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
    const control = input.closest("[data-reminder-id]");
    const panel = panelFor(control);
    const {visit} = selection(panel);
    if (!visit || control.querySelector("[data-call]:checked")?.value !== visit.id) {
      redraw(control, panel, "[data-day]:checked");
      return;
    }
    const weekly = control.querySelector("[data-weekly]").checked;
    const lead = leadSettings(visit, input.value, weekly, savedFor(visit));
    drafts.set(visit.id, input.value);
    repeatDrafts.set(visit.id, weekly);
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
      if (next) selectedVisits.set(panel.id, next.id);
      redraw(control, panel, "[data-day]:checked");
    } else if (event.target.matches("[data-call]")) {
      selectedVisits.set(panel.id, event.target.value);
      redraw(control, panel, "[data-call]:checked");
    }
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
    if (button.hasAttribute("data-step")) {
      input.stepUp(Number(button.dataset.step));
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
    if (button.hasAttribute("data-enable")) {
      updateLead(input);
      if (button.disabled || !input.reportValidity()) return;
    }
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
