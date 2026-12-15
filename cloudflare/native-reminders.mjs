import {nativeTransports, sendNative} from "./native-push.mjs";

export const root = "/api/native/v1";
export const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const credentialFormat = /^[a-f0-9]{64}$/;
export const MAX_JOBS = 32;
const WEEK = 604800;

export function validateNativeJob(job, now) {
  if (!job || !requestId.test(job.request_id ?? "") || !["stop", "facility"].includes(job.kind) ||
      !/^[a-z-]{1,32}$/.test(job.area ?? "") || typeof job.stop !== "string" || !job.stop ||
      job.stop.length > 160 || /[\p{Cc}/\\?#]/u.test(job.stop) || [".", ".."].includes(job.stop) ||
      !["en", "zh-Hant-TW"].includes(job.language) || typeof job.weekly !== "boolean" ||
      !Number.isSafeInteger(job.pickup) || job.pickup % 60 !== 0 ||
      !Number.isInteger(job.minutes) || job.minutes < 0 || job.minutes >= WEEK / 60 ||
      (job.revision != null && (!Number.isSafeInteger(job.revision) || job.revision <= 0))) return 400;
  if (job.pickup > now + WEEK) return 400;
  return job.pickup - job.minutes * 60 > now ? 200 : 409;
}

export function validProvider(platform, token) {
  return typeof token === "string" && (platform === "apns" ? /^[0-9a-f]{64,512}$/.test(token)
    : platform === "fcm" && /^[\w:-]{20,2048}$/.test(token));
}

export function nextNativeOccurrence(job, now) {
  const due = job.pickup - job.minutes * 60;
  return job.pickup + (1 + Math.floor(Math.max(0, now - due) / WEEK)) * WEEK;
}

export function messageFor(job, spot) {
  const taiwan = new Date((job.pickup + 28800) * 1000).toISOString();
  const params = new URLSearchParams({date: taiwan.slice(0, 10), lang: job.language});
  const url = `https://elise-wait.chosenconcept.workers.dev/open/${job.area}/${job.kind}/${encodeURIComponent(job.stop)}?${params}`;
  return {url, spot: Array.from(spot).slice(0, 230).join(""), language: job.language,
    occurrence: `${job.id}:${job.pickup}`, expires: job.pickup + 60};
}

export async function hashCredential(value) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function equals(left, right) {
  let difference = left.length ^ right.length;
  for (let i = 0; i < left.length; ++i) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

const response = (status, body) => ({status, body});
const publicJob = job => ({
  id: job.id, area: job.area, kind: job.kind, stop: job.stop, pickup: job.pickup, minutes: job.minutes,
  weekly: job.weekly, language: job.language, revision: job.revision,
});

export function createInstallationClass(DurableObject, {scheduledSpot, now, dispatch = sendNative}) {
  return class NativeInstallation extends DurableObject {
    async perform(action, credential, body, id) {
      return this.ctx.blockConcurrencyWhile(async () => {
        const storage = this.ctx.storage;
        let current = await storage.get("installation");
        const hash = await hashCredential(credential);
        if (current && !equals(hash, current.hash)) return response(401, {error: "installation_unauthorized"});
        if (action === "register") {
          if (!validProvider(body?.platform, body?.token)) return response(400, {error: "invalid_provider"});
          if (!nativeTransports(this.env)[body.platform]) return response(503, {error: "transport_unavailable"});
          if (current && current.platform !== body.platform) return response(409, {error: "platform_changed"});
          current = {hash, platform: body.platform, token: body.token, generation: (current?.generation ?? 0) + 1};
          await storage.transaction(async tx => {
            await tx.put("installation", current);
            await this.setAlarm(tx);
          });
          return response(200, {registered: true});
        }
        if (!current) return response(401, {error: "installation_unauthorized"});
        if (action === "list") return response(200, {registered: !!current.token,
          reminders: [...(await storage.list({prefix: "job:"})).values()].map(publicJob)});
        const key = "job:" + id;
        if (action === "cancel") {
          await storage.transaction(async tx => {
            await tx.delete(key);
            await this.setAlarm(tx);
          });
          return response(200, {cancelled: true});
        }
        const receiptKey = "receipt:" + body?.request_id;
        if (requestId.test(body?.request_id ?? "")) {
          const receipt = await storage.get(receiptKey);
          if (receipt) return receipt.id === id ? response(200, receipt.job) : response(409, {error: "request_id_reused"});
        }
        const status = validateNativeJob(body, now());
        if (status !== 200) return response(status, {error: status === 409 ? "reminder_time_passed" : "invalid_reminder"});
        if (!current.token || !nativeTransports(this.env)[current.platform]) return response(503, {error: "transport_unavailable"});
        const old = await storage.get(key);
        if ((old?.revision ?? null) !== (body.revision ?? null)) return response(409, {error: "reminder_changed"});
        const jobs = await storage.list({prefix: "job:", limit: MAX_JOBS});
        for (const job of jobs.values()) {
          if (job.id !== id && job.area === body.area && job.kind === body.kind && job.stop === body.stop &&
              job.pickup === body.pickup && job.minutes === body.minutes && job.weekly === body.weekly)
            return response(409, {error: "duplicate_reminder"});
        }
        if (!old && jobs.size >= MAX_JOBS)
          return response(409, {error: "too_many_reminders"});
        const spot = await scheduledSpot(this.env.ASSETS, body, body.pickup).catch(() => undefined);
        if (spot === undefined) return response(503, {error: "timetable_unavailable"});
        if (!spot) return response(409, {error: "pickup_changed"});
        const due = body.pickup - 60 * body.minutes;
        if (due <= now()) return response(409, {error: "reminder_time_passed"});
        const job = {...publicJob({...body, id, revision: (old?.revision ?? 0) + 1}), due, attempts: 0};
        const saved = publicJob(job);
        await storage.transaction(async tx => {
          await tx.put(key, job);
          await tx.put(receiptKey, {id, job: saved, time: now()});
          const receipts = [...(await tx.list({prefix: "receipt:"})).entries()].sort((a, b) => a[1].time - b[1].time);
          if (receipts.length > 128) await tx.delete(receipts.slice(0, receipts.length - 128).map(([name]) => name));
          await this.setAlarm(tx);
        });
        return response(200, saved);
      });
    }

    async setAlarm(storage) {
      const jobs = [...(await storage.list({prefix: "job:"})).values()];
      const due = Math.min(...jobs.map(job => job.due));
      if (Number.isFinite(due)) await storage.setAlarm(due * 1000);
      else await storage.deleteAlarm();
    }

    async alarm() {
      // Read one due entry per alarm. A provider request cannot block every job
      // in a queue for the Durable Object's whole concurrency window.
      return this.ctx.blockConcurrencyWhile(async () => {
        const storage = this.ctx.storage;
        const time = now();
        const entries = [...(await storage.list({prefix: "job:"})).entries()];
        const selected = entries.filter(([, job]) => job.due <= time).sort((a, b) => a[1].due - b[1].due)[0];
        if (!selected) return this.setAlarm(storage);
        const [key, job] = selected;
        const installation = await storage.get("installation");
        const expires = job.pickup + 60;
        let status = "expired";
        if (expires > time && installation) {
          let spot;
          try { spot = await scheduledSpot(this.env.ASSETS, job, job.pickup); } catch { status = "retry"; }
          if (spot && expires > now()) {
            status = installation.token
              ? await dispatch(installation, messageFor(job, spot), this.env)
              : "unavailable";
          }
        }
        await storage.transaction(async tx => {
          if (status === "invalid-token") {
            const latest = await tx.get("installation");
            if (latest?.generation === installation.generation) await tx.put("installation", {...latest, token: null});
          }
          if (["retry", "unavailable", "invalid-token"].includes(status) && now() < expires && job.attempts < 8) {
            job.attempts++;
            job.due = Math.min(expires, now() + Math.min(300, 15 * 2 ** (job.attempts - 1)));
            await tx.put(key, job);
          } else if (job.weekly) {
            job.pickup = nextNativeOccurrence(job, now());
            job.due = job.pickup - job.minutes * 60;
            job.attempts = 0;
            await tx.put(key, job);
          } else await tx.delete(key);
          await this.setAlarm(tx);
        });
      });
    }
  };
}

export async function nativeReminderResponse(request, env, readBody) {
  const path = new URL(request.url).pathname;
  const json = ({status, body}) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});
  const method = request.method;
  if (path === root + "/capabilities" && method === "GET") {
    return json(response(200, {version: 1, web_push: !!env.VAPID, fleet: (env.NATIVE_FLEET_AREAS ?? "").split(",").filter(Boolean), ...nativeTransports(env)}));
  }
  const installation = /^\/installations\/([0-9a-f-]{36})(?:\/(reminders)(?:\/([0-9a-f-]{36}))?)?$/.exec(path.slice(root.length));
  if (!installation || !requestId.test(installation[1]) || (installation[3] && !requestId.test(installation[3])))
    return json(response(404, {error: "unknown_endpoint"}));
  const [, key, reminders, id] = installation;
  const credential = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!credential || !credentialFormat.test(credential)) return json(response(401, {error: "installation_unauthorized"}));
  const action = !reminders && method === "PUT" ? "register" : reminders && !id && method === "GET" ? "list"
    : id && method === "PUT" ? "save" : id && method === "DELETE" ? "cancel" : null;
  if (!action) return json(response(405, {error: "method_not_allowed"}));
  let body;
  if (method === "PUT") {
    if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json")
      return json(response(415, {error: "expected_json"}));
    try { body = await readBody(request); }
    catch { return json(response(400, {error: "invalid_json"})); }
  }
  if (!env.NATIVE_INSTALLATIONS) return json(response(503, {error: "transport_unavailable"}));
  const object = env.NATIVE_INSTALLATIONS.getByName(key);
  return json(await object.perform(action, credential, body ?? null, id ?? null));
}
