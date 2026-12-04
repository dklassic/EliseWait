async function readText(response, limit) {
  if (!response.body || Number(response.headers.get("content-length")) > limit) throw Error("Invalid fleet size");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let size = 0, text = "";
  for (;;) {
    const {value, done} = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error("Fleet exceeds byte limit");
    }
    text += decoder.decode(value, {stream:true});
  }
}

function retryAt(header, now) {
  if (!header) return 0;
  if (/^\d+$/.test(header)) return Math.min(Number.MAX_SAFE_INTEGER, now + 1000 * Number(header));
  return Date.parse(header) || 0;
}

// Both objects use SQLite-backed storage (8 MB per key+value). Keep only the
// validated current fleet, never the original response or a resident's route.
const MAX_STORED_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();

function pack(snapshot) {
  const data = snapshot.routes instanceof Map
    ? {routes:[...snapshot.routes], conflicts:[...snapshot.conflicts]}
    : {vehicles:snapshot.vehicles};
  const bytes = encoder.encode(JSON.stringify(data));
  if (bytes.length > MAX_STORED_BYTES) throw Error("Normalized fleet exceeds storage limit");
  return bytes;
}

function unpack(slot, gate, config, now) {
  if (slot?.version !== 1 || slot.source !== config.url || !(slot.bytes instanceof Uint8Array) ||
      slot.bytes.length > MAX_STORED_BYTES || !Number.isSafeInteger(slot.retrieved) ||
      slot.retrieved < gate.until - config.interval || slot.retrieved > now || slot.retrieved >= gate.until) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(slot.bytes));
    if (config.mime === "text/csv") {
      if (!Array.isArray(data.routes) || !Array.isArray(data.conflicts)) return null;
      return {retrieved:slot.retrieved, routes:new Map(data.routes), conflicts:new Set(data.conflicts)};
    }
    return Array.isArray(data.vehicles) ? {retrieved:slot.retrieved, vehicles:data.vehicles} : null;
  } catch {
    return null;
  }
}

// Alarms sometimes arrive after another request has already filled a new slot.
// Re-arm that generation's expiry. Negative cooldowns have no payload to erase.
export async function expireFleetSnapshot(state, storage, clock) {
  await storage.transaction(async tx => {
    const gate = await tx.get("gate");
    if (!gate?.slot) return;
    if (gate.until > clock()) {
      await tx.setAlarm(gate.until);
    } else {
      await tx.delete("gate");
    }
  });
  if (state.gate && state.gate.until <= clock()) {
    delete state.gate;
    delete state.snapshot;
  }
}

export async function fleetSnapshot(state, storage, config, fetcher, clock) {
  const now = clock();
  if (!state.gate) {
    // If storage is unavailable, the cooldown is unknown. Do not contact the city.
    let saved;
    try { saved = await storage.get("gate"); }
    catch { return {status:503, retry:Math.ceil(config.interval / 1000)}; }
    if (saved?.until > now) {
      state.gate = {until:saved.until, status:saved.status};
      state.snapshot = unpack(saved.slot, saved, config, now);
    }
  }
  if (!state.gate || state.gate.until <= now) {
    state.snapshot = null;
    // Overwrite the preceding slot and commit the cooldown before fetching.
    state.gate = {until:now + config.interval, status:503};
    try {
      await storage.put("gate", state.gate);
      const response = await fetcher(config.url, {method:"GET", redirect:"manual", cache:"no-store", credentials:"omit",
        signal:AbortSignal.timeout(10_000)});
      if (response.status !== 200) {
        state.gate.status = response.status === 429 ? 429 : 503;
        state.gate.until = Math.max(state.gate.until, retryAt(response.headers.get("retry-after"), clock()));
        await storage.put("gate", state.gate);
        await response.body?.cancel();
      } else if (response.headers.get("content-type")?.toLowerCase().split(";")[0].trim() === config.mime) {
        const content = await readText(response, config.maxBytes);
        const retrieved = clock();
        const snapshot = {retrieved, ...config.decode(content, retrieved)};
        if (retrieved < state.gate.until) {
          state.snapshot = snapshot;
          const slot = {version:1, source:config.url, retrieved, bytes:pack(snapshot)};
          // Publish payload and cleanup together; on a failed write only the
          // already-reserved cooldown survives a restart.
          await storage.transaction(async tx => {
            await tx.put("gate", {...state.gate, slot});
            await tx.setAlarm(state.gate.until);
          });
        }
      } else {
        await response.body?.cancel();
      }
    } catch {
      // Timeout, malformed data and storage failures all observe the same cooldown.
    }
  }
  if (state.snapshot && state.gate.until > clock()) return {snapshot:state.snapshot};
  return {status:state.gate.status, retry:Math.max(1, Math.ceil((state.gate.until - clock())/1000))};
}
