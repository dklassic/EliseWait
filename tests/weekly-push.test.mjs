import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {createECDH, randomBytes} from "node:crypto";
import {mkdtemp, mkdir, readdir, rm, symlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {once} from "node:events";
import {createServer} from "node:http";
import {createInterface} from "node:readline";
import {DatabaseSync} from "node:sqlite";
import {setTimeout as delay} from "node:timers/promises";

test("weekly queue rechecks service, survives restart, sends once and advances", async () => {
    execFileSync("cargo", ["build", "--locked", "-p", "trash-api"]);
    const dir = await mkdtemp(join(tmpdir(), "weekly-pickup-"));
    let api, db, root, sends = 0;
    const receiver = createServer((req, res) => {
        assert.equal(req.headers["content-encoding"], "aes128gcm");
        sends++;
        req.resume();
        res.writeHead(201).end();
    });
    async function start() {
        api = spawn(resolve("target/debug/trash-api"), [], {
            env: {...process.env, TRASH_DIST:dir, TRASH_LISTEN:"127.0.0.1:0",
                TRASH_SNAPSHOTS:resolve("data/snapshots"), TRASH_VAPID_KEY:join(dir, "key"),
                TRASH_REMINDER_DB:join(dir, "queue"), TRASH_VAPID_SUBJECT:"mailto:test@example.org"},
            stdio:["ignore","pipe","inherit"],
        });
        const lines = createInterface({input:api.stdout});
        const [line] = await once(lines, "line");
        lines.close();
        root = line.split(" ").at(-1) + "/api/reminders";
    }
    async function stop() {
        if (api && api.exitCode === null && !api.signalCode) {
            const exit = once(api, "exit");
            api.kill();
            await exit;
        }
    }
    const post = (path, data) => fetch(root + path, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)});
    try {
        await mkdir(join(dir, "data/snapshots"), {recursive:true});
        for (const name of await readdir("crates/trash-web/static")) {
            if (name.endsWith(".js")) await symlink(resolve("crates/trash-web/static", name), join(dir, name));
        }
        execFileSync("openssl", ["ecparam","-name","prime256v1","-genkey","-noout","-out",join(dir,"key")]);
        const pickup = Math.floor(Date.now()/60000)*60 + 600;
        const wall = new Date((pickup + 8 * 3600)*1000).toISOString();
        const day = new Date(wall).getUTCDay() || 7;
        const guide = {areas:[{id:"test", schedule_source:"test"}], calendars:{test:{}}};
        const saveGuide = () => writeFile(join(dir,"data/guide.json"), JSON.stringify(guide));
        await saveGuide();
        const row = {id:"test", addr:"Test stop", time:wall.slice(11,16), lat:25, lon:121, days:{garbage:[day]}};
        await writeFile(join(dir,"data/snapshots/test.json"), JSON.stringify({records:[row]}));
        const key = createECDH("prime256v1");
        const rule = {area:"test", kind:"stop", stop:"test"};
        const request = {token:randomBytes(16).toString("hex"), pickup, minutes:5, english:true, spot:row.addr,
            weekly:rule, subscription:{endpoint:"https://fcm.googleapis.com/fcm/send/test", keys:{
                p256dh:key.generateKeys().toString("base64url"), auth:randomBytes(16).toString("base64url")}}};
        await start();
        assert.equal((await post("", {...request, weekly:{...rule, stop:"absent"}})).status, 422);
        assert.equal((await post("", request)).status, 200);
        await stop();
        db = new DatabaseSync(join(dir,"queue"));
        db.exec("PRAGMA busy_timeout = 5000");
        receiver.listen(0, "127.0.0.1");
        await once(receiver, "listening");
        // Only the test queue is wired to a local push receiver. Move its clock
        // forward by making the occurrence due without waiting for wall time.
        request.subscription.endpoint = "http://127.0.0.1:" + receiver.address().port + "/push";
        const forceDue = () => db.prepare("UPDATE reminders SET due=0,data=?").run(JSON.stringify(request));
        const week = 7*86400;
        async function checkAdvance(expected) {
            for (let i=0; i<100; i++) {
                const job = db.prepare("SELECT due,data FROM reminders").get();
                if (job?.due === expected-request.minutes*60 && JSON.parse(job.data).pickup === expected) return;
                await delay(100);
            }
            assert.fail("weekly reminder did not advance");
        }
        guide.calendars.test.exception = [{dates:[wall.slice(0,10)]}];
        await saveGuide();
        forceDue();
        await start();
        await checkAdvance(pickup+week);
        assert.equal(sends, 0);
        guide.calendars.test.exception = [];
        await saveGuide();
        forceDue();
        await checkAdvance(pickup+week);
        assert.equal(sends, 1);
        request.pickup -= 3*week;
        forceDue();
        await checkAdvance(pickup);
        assert.equal(sends, 1);
        assert.equal((await post("/cancel",{token:request.token})).status, 200);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reminders").get().n, 0);
    } finally {
        await stop();
        db?.close();
        receiver.close();
        await rm(dir,{recursive:true,force:true});
    }
});
