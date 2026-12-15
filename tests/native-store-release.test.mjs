import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash, generateKeyPairSync, verify} from "node:crypto";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {publishPlayInternal} from "../scripts/publish-play-internal.mjs";

const bundle = Buffer.from("Fixture Android App Bundle");
const hash = createHash("sha256").update(bundle).digest("hex");
const versionCode = 42;
const token = "fixture-token";
const {privateKey, publicKey} = generateKeyPairSync("rsa", {modulusLength: 2048});
const credential = {
  type: "service_account",
  client_email: "fixture@elise-fixture.iam.gserviceaccount.com",
  private_key: privateKey.export({format: "pem", type: "pkcs8"}),
};
const now = 1800000000;
const packagePath = "/androidpublisher/v3/applications/tw.elisewait.app/edits";
const editPath = packagePath + "/edit-1";
const internalPath = editPath + "/tracks/internal";
const bundlePath = "/upload" + editPath + "/bundles";
const publisher = "https://androidpublisher.googleapis.com";

function mock(overrides = {}) {
  const calls = [];
  const success = {
    "POST https://oauth2.googleapis.com/token": Response.json({access_token: token}),
    ["POST " + publisher + packagePath]: Response.json({id: "edit-1"}),
    ["GET " + publisher + internalPath]: Response.json({track: "internal", releases: [{versionCodes: ["41"]}]}),
    ["POST " + publisher + bundlePath]: Response.json({versionCode, sha256: hash}),
    ["PUT " + publisher + internalPath]: Response.json({
      track: "internal", releases: [{versionCodes: ["42"], status: "completed"}],
    }),
    ["POST " + publisher + editPath + ":commit"]: Response.json({id: "edit-1"}),
    ["DELETE " + publisher + editPath]: new Response(null, {status: 204}),
  };
  const fetcher = async (input, options) => {
    const url = new URL(input);
    const route = (options.method ?? "GET") + " " + url.origin + url.pathname;
    calls.push({route, url, options});
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.redirect, "error");
    if (url.origin === publisher) assert.equal(options.headers.Authorization, "Bearer " + token);
    const response = overrides[route] ?? success[route];
    assert.ok(response, "Unexpected release request: " + route);
    if (response instanceof Error) throw response;
    return response;
  };
  return {calls, run: () => publishPlayInternal({bundle, buildNumber: versionCode, credential, now, fetcher})};
}

test("Play release checks the uploaded hash and commits only the internal track", async () => {
  const {run, calls} = mock();
  assert.deepEqual(await run(), {track: "internal", editId: "edit-1", versionCode, sha256: hash});
  const [auth, edit, read, upload, update, commit] = calls;
  const assertion = auth.options.body.get("assertion").split(".");
  assert.equal(verify("RSA-SHA256", Buffer.from(assertion.slice(0, 2).join(".")), publicKey,
    Buffer.from(assertion[2], "base64url")), true);
  assert.deepEqual(JSON.parse(Buffer.from(assertion[1], "base64url")), {
    iss: credential.client_email, scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  });
  assert.equal(edit.route, "POST " + publisher + packagePath);
  assert.equal(read.route, "GET " + publisher + internalPath);
  assert.deepEqual(upload.options.body, bundle);
  assert.equal(upload.url.searchParams.get("uploadType"), "media");
  assert.deepEqual(JSON.parse(update.options.body), {
    track: "internal", releases: [{versionCodes: ["42"], status: "completed"}],
  });
  assert.equal(commit.url.searchParams.get("changesInReviewBehavior"), "ERROR_IF_IN_REVIEW");
  assert.equal(calls.length, 6);
});

test("a conflicting or altered bundle cannot update a track", async () => {
  const old = mock({
    ["GET " + publisher + internalPath]: Response.json({track: "internal", releases: [{versionCodes: ["42"]}]}),
  });
  await assert.rejects(old.run, /already contains/);
  assert.equal(old.calls.length, 4);
  assert.equal(old.calls.at(-1).route, "DELETE " + publisher + editPath);
  const mismatch = mock({
    ["POST " + publisher + bundlePath]: Response.json({versionCode, sha256: "0".repeat(64)}),
  });
  await assert.rejects(mismatch.run, /different bundle hash or version/);
  assert.equal(mismatch.calls.length, 5);
  assert.equal(mismatch.calls.at(-1).route, "DELETE " + publisher + editPath);
});

test("a commit rejection discards the edit and an ambiguous commit requires reconciliation", async () => {
  const route = "POST " + publisher + editPath + ":commit";
  const rejected = mock({[route]: Response.json({error: "sensitive server response"}, {status: 400})});
  await assert.rejects(rejected.run, {message: "Committing the internal release returned HTTP 400."});
  assert.equal(rejected.calls.at(-1).route, "DELETE " + publisher + editPath);
  const ambiguous = mock({[route]: Error("sensitive connection details")});
  await assert.rejects(ambiguous.run, /Check the internal track in Play Console/);
  assert.equal(ambiguous.calls.at(-1).route, route);
  assert.equal(ambiguous.calls.filter(call => call.route === route).length, 1);
});

test("Apple upload options are internal-only and preserve the signed build number", async t => {
  const directory = await mkdtemp(join(tmpdir(), "elise-apple-export-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const env = {...process.env, APPLE_TEAM_ID: "FIXTURE123", APPLE_PROFILE_NAME: "Elise Store"};
  const file = join(directory, "ExportOptions.plist");
  const options = (...args) => {
    execFileSync("python3", ["scripts/ios-export-options.py", args[0], file, ...args.slice(1)],
      {env, stdio: ["ignore", "pipe", "pipe"]});
    return JSON.parse(execFileSync("python3", ["-c",
      "import json, plistlib, sys; print(json.dumps(plistlib.load(open(sys.argv[1], 'rb'))))", file]));
  };
  const local = options("export");
  assert.equal(local.destination, "export");
  assert.equal(local.testFlightInternalTestingOnly, false);
  const upload = options("upload", "--internal");
  assert.deepEqual(upload, {...local, destination: "upload", testFlightInternalTestingOnly: true});
  assert.deepEqual(upload.provisioningProfiles, {"tw.elisewait.app": "Elise Store"});
  assert.equal(upload.manageAppVersionAndBuildNumber, false);
  assert.throws(() => options("upload"), /only internal TestFlight/);
});

test("hosted runners stop before reading signing or store credentials", () => {
  for (const marker of [{GITHUB_ACTIONS: "true"}, {CI: "true"}]) {
    const options = {env: {PATH: process.env.PATH, ...marker}, stdio: "pipe"};
    for (const platform of ["ios", "android"]) {
      assert.throws(() => execFileSync("bash",
        [`scripts/package-${platform}-release.sh`, "42", "--submit-internal"], options), /locally only/);
    }
    assert.throws(() => execFileSync(process.execPath,
      ["scripts/publish-play-internal.mjs", "fixture.aab", "42"], options), /locally only/);
    assert.throws(() => execFileSync(process.execPath, ["--input-type=module", "-e",
      'import {publishPlayInternal} from "./scripts/publish-play-internal.mjs"; await publishPlayInternal({});'],
    options), /locally only/);
  }
});

test("local packaging requires explicit internal submission and a positive build number", () => {
  // Exercise argument handling without invoking either SDK or a signing tool.
  const parse = (...args) => execFileSync("bash", ["-euc",
    'source scripts/native-release-options.sh; echo "$ELISE_BUILD_NUMBER $submit"', "package", ...args], {
    env: {PATH: process.env.PATH, ELISE_SUBMIT_INTERNAL: "true"}, stdio: "pipe", encoding: "utf8",
  }).trim();
  assert.equal(parse("42"), "42 false");
  assert.equal(parse("42", "--submit-internal"), "42 true");
  for (const args of [[], ["0"], ["-1"], ["1.1"], ["42", "--upload"], ["42", "--submit-internal", "extra"]]) {
    assert.throws(() => parse(...args), /usage:/);
  }
});
