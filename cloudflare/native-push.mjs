// APNs token auth and FCM HTTP v1. The caller owns scheduling and expiry.
const oauth = "https://oauth2.googleapis.com/token";
const timing = () => Math.floor(Date.now() / 1000);

function parse(value) {
  try { return JSON.parse(value ?? "null"); } catch { return null; }
}

function apple(env) {
  const data = parse(env.NATIVE_APNS);
  return data && ["sandbox", "production"].includes(data.environment) &&
    /^[A-Z0-9]{10}$/.test(data.team_id) && /^[A-Z0-9]{10}$/.test(data.key_id) &&
    /^[a-zA-Z0-9.-]+$/.test(data.topic) && typeof data.private_key === "string" ? data : null;
}

function google(env) {
  const data = parse(env.NATIVE_FCM);
  return data && /^[a-z][a-z0-9-]{4,62}$/.test(data.project_id) &&
    typeof data.client_email === "string" && typeof data.private_key === "string" ? data : null;
}

export function nativeTransports(env) {
  return {apns: !!apple(env), fcm: !!google(env)};
}

function bytes(value) {
  return Uint8Array.from(atob(value.replace(/-----[^-]+-----|\s/g, "")), char => char.charCodeAt(0));
}

function encode(value) {
  return btoa(String.fromCharCode(...value)).replaceAll("=", "").replaceAll("/", "_").replaceAll("+", "-");
}

async function jwt(header, claims, secret, algorithm) {
  const utf8 = new TextEncoder();
  const input = [header, claims].map(value => encode(utf8.encode(JSON.stringify(value)))).join(".");
  const key = await crypto.subtle.importKey("pkcs8", bytes(secret), algorithm, false, ["sign"]);
  const signature = await crypto.subtle.sign(algorithm, key, utf8.encode(input));
  return input + "." + encode(new Uint8Array(signature));
}

const cache = new Map();
async function authorization(kind, env, fetcher, now) {
  const raw = kind === "apns" ? env.NATIVE_APNS : env.NATIVE_FCM;
  // A deployment has one credential set per provider. Rotation replaces its cached JWT.
  const cached = cache.get(kind);
  if (cached?.raw === raw && cached.until > now) return cached.value;
  let value, until;
  if (kind === "apns") {
    const config = apple(env);
    value = await jwt({alg: "ES256", kid: config.key_id}, {iss: config.team_id, iat: now}, config.private_key,
      {name: "ECDSA", namedCurve: "P-256", hash: "SHA-256"});
    until = now + 2400;
  } else {
    const config = google(env);
    const assertion = await jwt({alg: "RS256", typ: "JWT"}, {iss: config.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: oauth, iat: now, exp: now + 3600}, config.private_key, {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"});
    const response = await fetcher(oauth, {method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000),
      body: new URLSearchParams({grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion})});
    if (!response.ok) throw Error("Unable to authorize FCM");
    const body = await response.json();
    if (!body.access_token || !Number.isFinite(body.expires_in)) throw Error("Invalid FCM authorization");
    value = body.access_token;
    until = now + Math.max(0, Math.min(3500, body.expires_in - 120));
  }
  cache.set(kind, {raw, until, value});
  return value;
}

export async function sendNative(installation, message, env, fetcher = fetch, time = timing,
  report = event => console.info(JSON.stringify(event))) {
  const {outcome, reason} = await nativeDeliveryResult(installation, message, env, fetcher, time);
  const {platform} = installation;
  if (["apns", "fcm"].includes(platform) && outcome !== "expired") {
    report({event: "native_push_delivery", provider: platform, outcome, reason});
  }
  return outcome;
}

export async function nativeDeliveryResult({platform, token}, message, env, fetcher = fetch, time = timing) {
  const clock = typeof time === "function" ? time : () => time;
  if (message.expires <= clock()) return {outcome: "expired", reason: "expired"};
  if (!["apns", "fcm"].includes(platform) || !nativeTransports(env)[platform]) {
    return {outcome: "unavailable", reason: "configuration"};
  }
  let key;
  try {
    key = await authorization(platform, env, fetcher, clock());
  } catch {
    return {outcome: "retry", reason: "authorization"};
  }
  try {
    const remaining = message.expires - clock();
    if (remaining <= 0) return {outcome: "expired", reason: "expired"};
    const headers = {authorization: `bearer ${key}`, "content-type": "application/json"};
    const title = message.language === "en" ? "Pickup reminder" : "收運提醒";
    const data = {url: message.url, occurrence: message.occurrence};
    let payload, endpoint;
    if (platform === "apns") {
      const config = apple(env);
      endpoint = `https://api${config.environment === "sandbox" ? ".sandbox" : ""}.push.apple.com/3/device/${token}`;
      Object.assign(headers, {"apns-topic": config.topic, "apns-expiration": String(message.expires),
        "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": message.occurrence});
      payload = {aps: {alert: {title, body: message.spot}, sound: "default"}, ...data};
    } else {
      endpoint = `https://fcm.googleapis.com/v1/projects/${google(env).project_id}/messages:send`;
      payload = {message: {token, notification: {title, body: message.spot}, data,
        android: {priority: "HIGH", ttl: `${Math.min(86400, remaining)}s`,
          notification: {tag: message.occurrence, channel_id: "pickups"}}}};
    }
    const response = await fetcher(endpoint, {method: "POST", headers, body: JSON.stringify(payload),
      redirect: "manual", signal: AbortSignal.timeout(8000)});
    if (response.ok) return {outcome: "accepted", reason: "accepted"};
    const failure = await response.json().catch(() => ({}));
    if ((platform === "apns" && response.status === 410 && failure?.reason === "Unregistered") ||
        (platform === "fcm" && response.status === 404 && Array.isArray(failure?.error?.details) &&
          failure.error.details.some(detail => detail?.errorCode === "UNREGISTERED"))) {
      return {outcome: "invalid-token", reason: "invalid-token"};
    }
    if ([401, 403].includes(response.status)) {
      cache.delete(platform);
      return {outcome: "retry", reason: "authorization"};
    }
    if (response.status === 429) return {outcome: "retry", reason: "rate-limited"};
    if (response.status >= 500) return {outcome: "retry", reason: "provider-error"};
    return {outcome: "rejected", reason: "rejected"};
  } catch {
    return {outcome: "retry", reason: "network"};
  }
}
