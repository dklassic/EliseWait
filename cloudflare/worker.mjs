import {createInstallationClass, nativeReminderResponse, root as nativeRoot} from "./native-reminders.mjs";
import {associationResponse} from "./associated-domains.mjs";
import {webDestination} from "./destinations.mjs";
import {editionResponse} from "./editions.mjs";
import {DurableObject} from "cloudflare:workers";
import {expireFleetSnapshot} from "./fleet-cache.mjs";
import {CHIAYI_PATH, chiayiResponse, readChiayiFleet} from "./chiayi.mjs";
import {NTPC_BASE, ntpcResponse, readNtpcRoute} from "./new-taipei.mjs";
import {nextOccurrence, now, scheduledSpot, sendPush, validToken, validate} from "./reminders.mjs";

const json = (body, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});
const base = "/api/reminders";

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(8192);
  let offset = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset)));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (["/.well-known/apple-app-site-association", "/.well-known/assetlinks.json"].includes(path))
      return associationResponse(path, env);
    if (path.startsWith(nativeRoot + "/")) return nativeReminderResponse(request, env, readBody);
    if (path.startsWith("/open/")) {
      const destination = webDestination(request);
      return destination ? Response.redirect(destination, 302) : new Response(null, {status: 404});
    }
    if (path.startsWith("/editions/")) return editionResponse(request, env);
    if (path === CHIAYI_PATH) return chiayiResponse(request, env);
    if (path.startsWith(NTPC_BASE)) return ntpcResponse(request, env);
    if (![base, base + "/cancel", base + "/key"].includes(path))
      return env.ASSETS.fetch(request);
    if (!env.VAPID) return json({error: "Push unavailable"}, 503);
    if (path === base + "/key") {
      if (request.method !== "GET") return json({error: "GET required"}, 405);
      return json({key: JSON.parse(env.VAPID).publicKey});
    }
    if (request.method !== "POST") return json({error: "POST required"}, 405);
    if (request.headers.has("Origin") && request.headers.get("Origin") !== url.origin)
      return json({error: "Invalid origin"}, 403);
    if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json")
      return json({error: "Expected JSON"}, 415);
    let data;
    try { data = await readBody(request); } catch { return json({error: "Invalid JSON"}, 400); }
    if (!validToken(data?.token)) return json({error: "Invalid reminder"}, 400);
    const object = env.REMINDERS.getByName(data.token);
    if (path === base + "/cancel") {
      await object.cancel();
      return json({cancelled: true});
    }
    const status = validate(data, now());
    if (status !== 200) return json({error: "Invalid pickup or reminder time"}, status);
    const result = await object.save(data);
    return result === 200 ? json({saved: true}) : json({error: "Pickup unavailable"}, result);
  }
};

// One object per private reminder token. Serialize updates, cancellation and dispatch
// for this token, while other subscriptions can be serviced independently.
export class PickupReminder extends DurableObject {
  async save(job) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (job.weekly) {
        const spot = await scheduledSpot(this.env.ASSETS, job.weekly, job.pickup);
        if (!spot) return 422;
        job.spot = spot;
      }
      const due = job.pickup - job.minutes * 60;
      if (due <= now()) return 409;
      await this.store(job, due);
      return 200;
    });
  }

  async store(job, due) {
    await this.ctx.storage.transaction(async tx => {
      await tx.put("job", job);
      await tx.setAlarm(due * 1000);
    });
  }

  async clear() {
    await this.ctx.storage.transaction(async tx => {
      await tx.delete("job");
      await tx.deleteAlarm();
    });
  }

  async cancel() {
    return this.ctx.blockConcurrencyWhile(() => this.clear());
  }

  async alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const job = await this.ctx.storage.get("job");
      if (!job) return;
      const due = job.pickup - job.minutes * 60;
      if (due > now()) return this.store(job, due);
      const expires = job.pickup + 60;
      if (now() < expires) {
        try {
          const spot = job.weekly ? await scheduledSpot(this.env.ASSETS, job.weekly, job.pickup) : job.spot;
          if (spot && now() < expires) {
            const result = await sendPush({...job, spot}, JSON.parse(this.env.VAPID));
            if (result.status === 404 || result.status === 410) return this.clear();
            if (!result.ok) throw Error("Push unavailable");
          }
        } catch {
          // Retry transient timetable and push failures only within this pickup window.
          return this.store(job, Math.min(expires, now() + 30));
        }
      }
      if (!job.weekly) return this.clear();
      job.pickup = nextOccurrence(job, now());
      return this.store(job, job.pickup - job.minutes * 60);
    });
  }
}

// A single object coordinates all New Taipei routes and all foreground viewers.
export class NewTaipeiFleet extends DurableObject {
  cache = {};
  alarm() {
    return this.ctx.blockConcurrencyWhile(() => expireFleetSnapshot(this.cache, this.ctx.storage, Date.now));
  }
  route(id, allowed) {
    return this.ctx.blockConcurrencyWhile(() => readNtpcRoute(this.cache, this.ctx.storage, id, fetch, Date.now, allowed));
  }
}

export class ChiayiFleet extends DurableObject {
  cache = {};
  alarm() {
    return this.ctx.blockConcurrencyWhile(() => expireFleetSnapshot(this.cache, this.ctx.storage, Date.now));
  }
  read() {
    return this.ctx.blockConcurrencyWhile(() => readChiayiFleet(this.cache, this.ctx.storage, fetch, Date.now));
  }
}

export const NativeInstallation = createInstallationClass(DurableObject, {scheduledSpot, now});
