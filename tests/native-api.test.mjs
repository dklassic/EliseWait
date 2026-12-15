import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {createInterface} from "node:readline";
import test from "node:test";

test("Axum serves native jobs across restarts and keeps cancellations available when delivery is disabled", async t => {
  execFileSync("cargo", ["build", "--locked", "-p", "trash-api"]);
  const dir = await mkdtemp(join(tmpdir(), "elise-native-api-"));
  let child, root;
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
  }
  t.after(async () => { await stop(); await rm(dir, {recursive:true, force:true}); });
  async function start(config) {
    const env = {...process.env, TRASH_DIST:dir, TRASH_LISTEN:"127.0.0.1:0",
      TRASH_SNAPSHOTS:resolve("data/snapshots"), TRASH_REMINDER_DB:join(dir, "queue"),
      NATIVE_APNS:JSON.stringify(config)};
    delete env.NATIVE_FCM;
    delete env.TRASH_VAPID_KEY;
    delete env.TRASH_DATABASE_URL;
    child = spawn(resolve("target/debug/trash-api"), [], {env, stdio:["ignore","pipe","inherit"]});
    const lines = createInterface({input:child.stdout});
    try {
      const [line] = await Promise.race([
        once(lines, "line"),
        once(child, "exit").then(([code]) => { throw Error("Axum exited before listening: " + code); }),
      ]);
      root = line.split(" ").at(-1) + "/api/native/v1";
    } finally {
      lines.close();
    }
  }
  const fixture = JSON.parse(await readFile("tests/fixtures/native-reminder-schedule.json", "utf8"));
  const installation = "/installations/" + fixture.installation;
  const reminders = installation + "/reminders";
  const mutation = reminders + "/" + fixture.job_id;
  const key = "a".repeat(64);
  const author = "b".repeat(64);
  const registration = {platform:"apns", token:"f".repeat(64)};
  const config = {environment:"sandbox", team_id:"ABCDEFGHIJ", key_id:"0123456789", topic:"tw.elisewait.app",
    private_key:"unused test credential"};

  async function send(path, method = "GET", body, secret = key) {
    const response = await fetch(root + path, {
      method,
      headers: {"Authorization":"Bearer " + secret, "Content-Type":"application/json"},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return {status:response.status, body:await response.json()};
  }
  await mkdir(join(dir, "data/snapshots"), {recursive:true});
  for (const name of await readdir("crates/trash-web/static")) {
    if (name.endsWith(".js")) await symlink(resolve("crates/trash-web/static", name), join(dir, name));
  }
  // Keep the job safely in the future. This test never sends a provider request.
  const pickup = Math.floor(Date.now() / 60000) * 60 + 600;
  const taiwan = new Date((pickup + 28800) * 1000);
  const date = taiwan.toISOString().slice(0, 10);
  const row = {...fixture.snapshot.records[0], time:taiwan.toISOString().slice(11,16),
    days:{garbage:[taiwan.getUTCDay() || 7]}};
  const guide = {...fixture.guide, calendars:{taipei:{}}};
  const writeGuide = () => writeFile(join(dir, "data/guide.json"), JSON.stringify(guide));
  await writeGuide();
  await writeFile(join(dir, "data/snapshots/fixture.json"), JSON.stringify({records:[row]}));

  await start({});
  assert.equal((await send("/capabilities")).body.apns, false);
  assert.equal((await send(installation, "PUT", registration)).status, 503);
  const dropOff = await fetch(new URL("/open/taipei/facility/fixture-dropoff?lang=en", root), {redirect: "manual"});
  assert.equal(dropOff.status, 307);
  assert.equal(dropOff.headers.get("location"), "/#trucks?area=taipei&facility=fixture-dropoff&lang=en");
  for (const [path, expected] of [
    ["/open/taipei/item/bamboo-shoot-husk?date=2026-12-04&lang=zh-Hant-TW",
      "/#guide?area=taipei&item=bamboo-shoot-husk&date=2026-12-04&lang=zh-Hant-TW"],
    ["/open/taipei/route/fixture-route?date=2026-12-04&stream=garbage&lang=en",
      "/#trucks?area=taipei&line=fixture-route&date=2026-12-04&stream=general&lang=en"],
  ]) {
    const fallback = await fetch(new URL(path, root), {redirect: "manual"});
    assert.equal(fallback.status, 307);
    assert.equal(fallback.headers.get("location"), expected);
  }
  await stop();

  await start(config);
  assert.equal((await send("/capabilities")).body.apns, true);
  assert.deepEqual(await send(installation, "PUT", registration), {status:200, body:{registered:true}});
  assert.equal((await send(reminders, "GET", undefined, author)).status, 401);
  const job = {...fixture.job, pickup};
  const created = await send(mutation, "PUT", job);
  assert.equal(created.status, 200);
  assert.equal(created.body.pickup, pickup);
  assert.equal(created.body.revision, 1);
  assert.deepEqual(await send(mutation, "PUT", job), created);

  guide.calendars.taipei.exception = [{dates:[date]}];
  await writeGuide();
  const edit = {...job, revision:1, request_id:fixture.job_id};
  assert.deepEqual(await send(mutation, "PUT", edit), {status:409, body:{error:"pickup_changed"}});
  assert.deepEqual(await send(mutation, "PUT", job), created);
  guide.calendars.taipei.exception = [];
  await writeGuide();
  const updated = await send(mutation, "PUT", edit);
  assert.equal(updated.status, 200);
  assert.equal(updated.body.revision, 2);
  await stop();

  await start({});
  assert.equal((await send("/capabilities")).body.apns, false);
  assert.deepEqual((await send(reminders)).body.reminders, [updated.body]);
  assert.equal((await send(mutation, "DELETE", undefined, author)).status, 401);
  assert.deepEqual(await send(mutation, "DELETE"), {status:200, body:{cancelled:true}});
  assert.deepEqual(await send(mutation, "DELETE"), {status:200, body:{cancelled:true}});
  await stop();

  await start(config);
  assert.deepEqual((await send(reminders)).body.reminders, []);
});
