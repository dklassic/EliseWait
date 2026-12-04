// Publisher timestamps without a zone are Taiwan local time, including Taichung's basic ISO form.
function observationTime(value) {
  if (typeof value !== "string") return NaN;
  const extended = value.trim().replace(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/,
    "$1-$2-$3T$4:$5:$6"
  ).replaceAll("/", "-");
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(extended);
  if (!match) return NaN;
  const wall = match[1] + "T" + match[2] + ":" + (match[3] || "00");
  const calendar = new Date(wall + "Z");
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 19) !== wall) return NaN;
  const zone = (match[5] || "+08:00").replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  return Date.parse(wall + (match[4] || "") + zone);
}

const adapters = new Set(["new_taipei_positions", "taichung_positions", "kaohsiung_positions", "tainan_positions", "chiayi_city_positions"]);

export function permitted(feed, page = location, supported = adapters) {
  if (!supported.has(feed?.adapter) || !Number.isSafeInteger(feed.min_interval_seconds) ||
      feed.min_interval_seconds < 1 || !Array.isArray(feed.hosts)) return false;
  try {
    if (feed.adapter === "new_taipei_positions") {
      if (feed.url !== "/api/trucks/new-taipei/fleet" || feed.min_interval_seconds < 300 ||
          !feed.hosts.includes("data.ntpc.gov.tw")) return false;
    } else if (feed.adapter === "chiayi_city_positions") {
      if (feed.url !== "/api/trucks/chiayi-city" || feed.min_interval_seconds < 300 ||
          !feed.hosts.includes("cleaner.web.cycepb.gov.tw")) return false;
    } else {
      const endpoint = new URL(feed.url);
      if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
          endpoint.port || !feed.hosts.includes(endpoint.hostname)) return false;
    }
    const loopback = ["http:", "https:"].includes(page.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(page.hostname);
    if (feed.status === "test_origin_only") return loopback;
    if (feed.status === "verified" && feed.allow_loopback === true && loopback) return true;
    return feed.status === "verified" && page.protocol === "https:" &&
      (feed.verified_origin === page.origin || feed.verified_origin === page.origin + "/");
  } catch {
    return false;
  }
}

function coordinate(value) {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) return NaN;
  return Number(value);
}

function relayRows(payload, source) {
  if (source === "chiayi-city-truck-positions" && Array.isArray(payload)) {
    // Chiayi calls its latitude car_x, and its longitude car_y.
    return payload.map(row => ({car:row?.CarNo, linid:row?.CarName, location:row?.Caption,
      time:row?.LastUpdate, x:row?.car_y, y:row?.car_x}));
  }
  if (payload?.source !== source || !Array.isArray(payload.vehicles)) return null;
  return payload.vehicles.map(row => ({car:row?.id, linid:row?.route, location:row?.address,
    time:Number.isSafeInteger(row?.when) && Math.abs(row.when) <= 8640000000000000 ?
      new Date(row.when).toISOString() : "", x:row?.lon, y:row?.lat}));
}

export function observations(payload, adapter) {
  let rows;
  if (adapter === "chiayi_city_positions") rows = relayRows(payload, "chiayi-city-truck-positions");
  if (adapter === "new_taipei_positions") rows = relayRows(payload, "new-taipei-truck-positions");
  if (adapter === "taichung_positions") rows = payload;
  if ((adapter === "kaohsiung_positions" || adapter === "tainan_positions") && payload?.success === true &&
      (payload.errorCode === undefined || payload.errorCode === 0)) rows = payload.data;
  if (!Array.isArray(rows)) throw Error("Unrecognized municipal GPS response");

  const vehicles = new Map(), ambiguous = new Set();
  for (const row of rows) {
    if (!row || typeof row.car !== "string" || !row.car.trim()) continue;
    const lon = coordinate(adapter === "taichung_positions" ? row.X : row.x);
    const lat = coordinate(adapter === "taichung_positions" ? row.Y : row.y);
    const when = observationTime(row.time);
    if (!(lat >= 21 && lat <= 27 && lon >= 117 && lon <= 123) || !Number.isFinite(when)) continue;
    const id = row.car.trim();
    const prior = vehicles.get(id);
    const route = String((adapter === "taichung_positions" ? row.lineid : row.linid) ?? "");
    if (adapter === "chiayi_city_positions" && (id.length > 30 || route.length > 60)) continue;
    if (!prior || when > prior.when) {
      ambiguous.delete(id);
      vehicles.set(id, {id, route, address: String(row.location ?? ""), lat, lon, when});
    } else if (when === prior.when && (lat !== prior.lat || lon !== prior.lon || route !== prior.route ||
        (["taichung_positions","chiayi_city_positions","kaohsiung_positions"].includes(adapter) && String(row.location ?? "") !== prior.address))) ambiguous.add(id);
  }
  if (rows.length && !vehicles.size) throw Error("No valid vehicle records");
  return [...vehicles.values()].filter(row => !ambiguous.has(row.id)).sort((a, b) => b.when - a.when || a.id.localeCompare(b.id));
}

export function freshObservation(row, intervalSeconds, now = Date.now()) {
  return Number.isFinite(row.when) && row.when >= now - 2 * intervalSeconds * 1000 && row.when <= now + 60000;
}

function retryTime(value, now) {
  if (!value) return NaN;
  return /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
}

// A map and list share this controller. Per-feed history and deadlines live only in this tab.
export function createPoller(browser, {decode = observations, supported = adapters, authorize = permitted, timeoutMs = 20_000} = {}) {
  const feeds = new Map();
  let current, listener, timer, flight;
  let pageActive = true;

  function stopRequest() {
    browser.clearTimeout(timer);
    if (!flight) return;
    browser.clearTimeout(flight.timeout);
    flight.controller.abort();
    flight = null;
  }

  function wake() {
    browser.clearTimeout(timer);
    if (!listener || !pageActive) return;
    if (!authorize(current, browser.location, supported)) {
      listener({status: "unavailable", rows: []});
      return;
    }
    const feed = current;
    // "paused" also describes the cooldown after the first request is interrupted.
    const last = feeds.get(feed.url) ?? {rows: [], status: "paused", due: 0, errors: 0};
    if (browser.document.hidden || !browser.navigator.onLine) {
      stopRequest();
      listener({...last, status: browser.navigator.onLine ? "paused" : "offline"});
      return;
    }
    if (flight) return;
    const now = browser.Date.now();
    if (last.due > now) {
      timer = browser.setTimeout(wake, Math.min(last.due - now, 2147483647));
      listener({...last});
      return;
    }
    const interval = Math.max(60, feed.min_interval_seconds) * 1000;
    last.due = now + interval;
    feeds.set(feed.url, last);
    const controller = new AbortController();
    const timeout = browser.setTimeout(() => controller.abort("timeout"), timeoutMs);
    flight = {controller, timeout};
    listener({...last, status: "loading"});
    if (!controller.signal.aborted) void read();

    async function read() {
      try {
        const response = await browser.fetch(feed.url, {
          mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
          redirect: "error", signal: controller.signal
        });
        if (controller.signal.aborted) throw Error("Request interrupted");
        if (!response.ok) {
          const retry = retryTime(response.headers.get("Retry-After"), browser.Date.now());
          if (Number.isFinite(retry)) last.due = Math.max(last.due, retry);
          throw Error("Municipal feed HTTP " + response.status);
        }
        const rows = decode(await response.json(), feed.adapter);
        if (controller.signal.aborted) throw Error("Request interrupted");
        Object.assign(last, {rows, status: "ok", started: now, received: browser.Date.now(),
          responseDate: response.headers.get("Date"), responseAge: response.headers.get("Age"), errors: 0});
      } catch {
        if (flight?.controller !== controller) return;
        last.errors++;
        last.status = "failed";
        last.due = Math.max(last.due, browser.Date.now() + interval * Math.min(8, 2 ** last.errors));
      } finally {
        browser.clearTimeout(timeout);
        if (flight?.controller === controller) {
          flight = null;
          wake();
        }
      }
    }
  }

  browser.document.addEventListener("visibilitychange", wake);
  browser.addEventListener("offline", wake);
  browser.addEventListener("online", wake);
  browser.addEventListener("pagehide", () => { pageActive = false; stopRequest(); });
  browser.addEventListener("pageshow", () => { pageActive = true; wake(); });

  return {
    attach(feed, onUpdate) {
      if (current === feed && flight) {
        listener = onUpdate;
        listener({...feeds.get(feed.url), status: "loading"});
        return;
      }
      stopRequest();
      current = feed;
      listener = onUpdate;
      wake();
    },
    pause() {
      stopRequest();
      current = null;
      listener = null;
    }
  };
}

let activePoller;
export function attach(feed, onUpdate) {
  activePoller ??= createPoller(window);
  activePoller.attach(feed, onUpdate);
}
export function pause() {
  activePoller?.pause();
}
