import {createHash, sign} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const application = "/androidpublisher/v3/applications/tw.elisewait.app/edits";
const publisher = "https://androidpublisher.googleapis.com";
const oauth = "https://oauth2.googleapis.com/token";
const scope = "https://www.googleapis.com/auth/androidpublisher";

async function request(fetcher, step, url, options) {
  try {
    return await fetcher(url, {redirect: "error", signal: AbortSignal.timeout(30_000), ...options});
  } catch {
    throw Error(step + " did not return a response.");
  }
}

async function json(response, step) {
  if (!response.ok) throw Error(step + " returned HTTP " + response.status + ".");
  try {
    return await response.json();
  } catch {
    throw Error(step + " returned an unreadable response.");
  }
}

async function accessToken(credential, fetcher, now) {
  if (credential?.type !== "service_account" || typeof credential.client_email !== "string" ||
      !credential.client_email.endsWith(".gserviceaccount.com") ||
      typeof credential.private_key !== "string") {
    throw Error("An Android Publisher service account key is required.");
  }
  const part = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = part({alg: "RS256", typ: "JWT"}) + "." + part({
    iss: credential.client_email, scope, aud: oauth, iat: now, exp: now + 3600,
  });
  let assertion;
  try {
    assertion = unsigned + "." + sign("RSA-SHA256", Buffer.from(unsigned), credential.private_key).toString("base64url");
  } catch {
    throw Error("Unable to sign the Android Publisher service account assertion.");
  }
  const response = await request(fetcher, "Google OAuth", oauth, {
    method: "POST",
    body: new URLSearchParams({grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion}),
  });
  const data = await json(response, "Google OAuth");
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw Error("Google OAuth did not return an access token.");
  }
  return data.access_token;
}

function requireLocalRelease() {
  if (process.env.GITHUB_ACTIONS === "true" || ![undefined, "", "false", "0"].includes(process.env.CI)) {
    throw Error("EliseWait app builds and releases run locally only. See docs/native-release.md.");
  }
}

export async function publishPlayInternal({
  bundle, buildNumber, credential, fetcher = fetch, now = Math.floor(Date.now() / 1000),
}) {
  if (fetcher === fetch) requireLocalRelease();
  if (!Number.isSafeInteger(buildNumber) || buildNumber < 1 || buildNumber > 2_100_000_000) {
    throw Error("Use a positive Play build number up to 2,100,000,000.");
  }
  if (!(bundle instanceof Uint8Array) || bundle.length === 0) throw Error("An Android App Bundle is required.");

  const sha256 = createHash("sha256").update(bundle).digest("hex");
  const token = await accessToken(credential, fetcher, now);
  const send = (step, path, {headers, ...options} = {}) => request(fetcher, step, publisher + path, {
    ...options, headers: {Authorization: "Bearer " + token, ...headers},
  });
  const created = await send("Creating the Play edit", application, {
    method: "POST", headers: {"Content-Type": "application/json"}, body: "{}",
  });
  const edit = await json(created, "Creating the Play edit");
  if (typeof edit.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(edit.id)) throw Error("Google Play did not return an edit ID.");
  const path = application + "/" + edit.id;
  const track = path + "/tracks/internal";
  let committing = false;
  try {
    const current = await send("Reading the internal track", track);
    if (current.status !== 404) {
      const listing = await json(current, "Reading the internal track");
      if (listing.track !== "internal") throw Error("Google Play did not return the internal track.");
      if (listing.releases?.some(release => release.versionCodes?.some(version => Number(version) >= buildNumber))) {
        throw Error("The internal track already contains this build number or a newer one.");
      }
    }
    const upload = await send("Uploading the bundle", "/upload" + path + "/bundles?uploadType=media", {
      method: "POST", headers: {"Content-Type": "application/octet-stream"},
      body: bundle, signal: AbortSignal.timeout(180_000),
    });
    const uploaded = await json(upload, "Uploading the bundle");
    if (uploaded.versionCode !== buildNumber || uploaded.sha256?.toLowerCase() !== sha256) {
      throw Error("Google Play returned a different bundle hash or version code.");
    }
    const updated = await send("Updating the internal track", track, {
      method: "PUT", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({track: "internal", releases: [{versionCodes: [String(buildNumber)], status: "completed"}]}),
    });
    const release = await json(updated, "Updating the internal track");
    if (release.track !== "internal" || !release.releases?.some(row =>
      row.status === "completed" && row.versionCodes?.includes(String(buildNumber)))) {
      throw Error("Google Play did not confirm the expected internal track update.");
    }
    committing = true;
    const response = await send("Committing the internal release", path + ":commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW",
      {method: "POST"});
    if (!response.ok && response.status < 500 && response.status !== 408) committing = false;
    const committed = await json(response, "Committing the internal release");
    if (committed.id !== edit.id) throw Error("Google Play returned a different edit ID at commit.");
    return {track: "internal", editId: edit.id, versionCode: buildNumber, sha256};
  } catch (failure) {
    if (committing) {
      throw Error(failure.message + " Check the internal track in Play Console before retrying this build.");
    }
    await send("Discarding the Play edit", path, {method: "DELETE"}).catch(() => {});
    throw failure;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    requireLocalRelease();
    const [path, number] = process.argv.slice(2);
    if (!path || !/^[1-9]\d*$/.test(number)) throw Error("Usage: publish-play-internal.mjs SIGNED_AAB BUILD_NUMBER");
    let credential;
    try {
      credential = JSON.parse(Buffer.from(process.env.ELISE_PLAY_SERVICE_ACCOUNT_BASE64 ?? "", "base64"));
    } catch {
      throw Error("Set ELISE_PLAY_SERVICE_ACCOUNT_BASE64 to the Play service account key.");
    }
    const result = await publishPlayInternal({bundle: await readFile(path), buildNumber: Number(number), credential});
    console.log(JSON.stringify(result));
  } catch (failure) {
    console.error(failure.message);
    process.exitCode = 1;
  }
}
