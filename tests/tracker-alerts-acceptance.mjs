const NativeDate = Date;
let instant = NativeDate.parse("2026-12-15T17:40:00+08:00");
const timeout = window.setTimeout.bind(window);
let fireAlert;
window.setTimeout = (callback, delay, ...args) => {
  const id = timeout(callback, delay, ...args);
  if (delay === 45 * 60000) fireAlert = () => { clearTimeout(id); callback(...args); };
  return id;
};
window.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};
const q = selector => document.querySelector(selector);
const check = (ok, message) => { if (!ok) throw Error(message); };
async function waitFor(test, label) {
  const deadline = performance.now() + 8000;
  while (!test()) {
    if (performance.now() > deadline) throw Error("Timeout waiting for " + label + " " + location.hash);
    await new Promise(done => setTimeout(done, 20));
  }
}
async function audit() {
  const original = window.fetch;
  const pushes = [];
  window.fetch = async (url, options) => {
    if (String(url).includes("api/reminders")) {
      if (options?.body) pushes.push(JSON.parse(options.body));
      return Response.json({key: "AQ"});
    }
    return original(url, options);
  };
  Object.defineProperty(window, "Notification", {configurable: true, value: {permission: "granted"}});
  Object.defineProperty(navigator.serviceWorker, "getRegistration", {configurable: true, value: async () =>
    ({active: true, pushManager: {getSubscription: async () => ({endpoint: "test-subscription"})}})});
  const saved = () => Object.values(JSON.parse(localStorage.getItem("tw-guide-reminders") || "{}"));
  const button = () => q('[data-remind="late"]');
  await waitFor(button, "list alert");
  q("#stop-list-details").open = true;
  const options = button().closest("details.visit-options");
  if (options) options.open = true;
  check(button().getAttribute("aria-pressed") === "false", "New alert should be off");
  button().click();
  check(button().getAttribute("aria-pressed") === "true" && saved().length === 1, "Alert did not activate");
  button().closest("article").querySelector("[data-track-pickup]").click();
  await waitFor(() => q(".pickup-preview [data-remind]"), "detail alert");
  check(button().getAttribute("aria-pressed") === "true" && button().textContent.includes("18:25"), "Detail lost the active list alert");
  button().click();
  check(saved().length === 0 && button().getAttribute("aria-pressed") === "false", "Detail did not cancel the list alert");
  q(".pickup-nav a").click();
  await waitFor(() => q('#listing [data-remind="late"]'), "return to list");
  q("#stop-list-details").open = true;
  const row = button().closest("details.visit-options");
  if (row) row.open = true;
  check(button().getAttribute("aria-pressed") === "false", "Returning to list lost the cancellation");
  button().click();
  button().closest("article").querySelector("[data-track-pickup]").click();
  await waitFor(() => q(".pickup-preview [data-remind]"), "reopened alert");
  q(".stop-alerts [data-settings]").click();
  const checked = q(".stop-alerts [data-call]:checked");
  check(checked && JSON.parse(checked.value)[2] === "late", "Wrong pickup selected at multi-visit stop");
  q(".stop-alerts [data-enable]").click();
  await waitFor(() => q(".stop-alerts [data-cancel]"), "saved push reminder");
  check(pushes.length === 1 && pushes[0].pickup === Date.parse("2026-12-15T18:30:00+08:00") / 1000,
    "Submitted a different visit");
  check(q(".stop-alerts .reminder-confirmed time")?.textContent.includes("18:25") && !q(".stop-alerts .reminder-editor"),
    "Saved reminder does not show the alert time");
  q(".stop-alerts [data-settings]").click();
  check(q(".stop-alerts [data-enable]").disabled, "Duplicate reminder can be submitted");
  q(".stop-alerts [data-settings]").click();
  q(".stop-alerts [data-cancel]").click();
  await waitFor(() => !q(".stop-alerts [data-cancel]") && !q(".stop-alerts [data-settings]").disabled, "cancel push");
  check(pushes.length === 2 && pushes[1].token === pushes[0].token && saved().length === 1,
    "Cancelling a device reminder should preserve the separate in-page alert");
  instant = Date.parse("2026-12-15T18:25:00+08:00");
  check(fireAlert, "Alert timer was not scheduled");
  fireAlert();
  await waitFor(() => q('#tracker-alert [role="alert"]')?.textContent.includes("18:30"), "foreground pickup alert");
  check(saved().length === 0 && button().getAttribute("aria-pressed") === "false", "Fired alert still active");
  document.dispatchEvent(new Event("visibilitychange"));
  const alerts = document.querySelectorAll("#tracker-alert p").length;
  q("#tracker-alert button").click();
  check(!q("#tracker-alert"), "Alert not dismissible");
  const date = q("[data-preview-date]");
  date.value = "2026-12-24";
  date.dispatchEvent(new Event("change", {bubbles: true}));
  await waitFor(() => q(".stop-alerts .meta")?.textContent.match(/seven days|七天/), "push scheduling window");
  check(Date.parse(q(".stop-alerts .meta time").dateTime) === Date.parse("2026-12-17T18:30:00+08:00"),
    "Wrong time for the seven-day scheduling window");
  check(!q(".stop-alerts [data-settings]"), "Device reminder offered more than a week out");
  instant = Date.parse("2026-12-17T18:29:00+08:00");
  document.dispatchEvent(new Event("visibilitychange"));
  check(!q(".stop-alerts [data-settings]"), "Device reminder offered one minute too early");
  instant += 60000;
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => q(".stop-alerts [data-settings]"), "exact seven-day scheduling boundary");
  q(".stop-alerts [data-settings]").click();
  check(!q(".stop-alerts [data-enable]").disabled && q(".stop-alerts [data-once]").checked &&
    JSON.parse(q(".stop-alerts [data-call]:checked").value)[3] === Date.parse("2026-12-24T18:30:00+08:00") / 1000,
    "Boundary should select the exact one-time visit");
  return {time: new Date(pushes[0].pickup * 1000 + 8 * 3600000).toISOString().slice(11, 16), alerts};
}

try {
  await fetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await fetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
