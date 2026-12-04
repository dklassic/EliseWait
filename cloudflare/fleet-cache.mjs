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

// The calling Durable Object serializes readers. Only the cooldown survives
// hibernation; vehicle coordinates are held in memory for the current interval.
export async function fleetSnapshot(state, storage, config, fetcher, clock) {
  const now = clock();
  const gate = state.gate || await storage.get("gate") || {until:0, status:503};
  if (gate.until > now) {
    state.gate = gate;
  } else {
    state.snapshot = null;
    state.gate = {until: now + config.interval, status:503};
    await storage.put("gate", state.gate);
    try {
      const response = await fetcher(config.url, {method:"GET", redirect:"manual", cache:"no-store", credentials:"omit",
        signal:AbortSignal.timeout(10_000)});
      if (response.status !== 200) {
        state.gate.status = response.status === 429 ? 429 : 503;
        state.gate.until = Math.max(state.gate.until, retryAt(response.headers.get("retry-after"), clock()));
        await response.body?.cancel();
        await storage.put("gate", state.gate);
      } else if (response.headers.get("content-type")?.toLowerCase().split(";")[0].trim() === config.mime) {
        const content = await readText(response, config.maxBytes);
        const retrieved = clock();
        state.snapshot = {retrieved, ...config.decode(content, retrieved)};
      } else {
        await response.body?.cancel();
      }
    } catch {
      // Timeout, malformed data and transport failures all observe the same cooldown.
    }
  }
  if (state.snapshot) return {snapshot:state.snapshot};
  return {status:state.gate.status, retry:Math.max(1, Math.ceil((state.gate.until - clock())/1000))};
}
