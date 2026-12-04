import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {expireFleetSnapshot} from "./fleet-cache.mjs";
import {NTPC_FEED, ntpcFleet, readNtpcRoute} from "./new-taipei.mjs";

const header = "lineid,car,time,location,longitude,latitude";
const fix = (route, plate, time) => [route, plate, time, '"road, with ""quotes"""', 121.5, 25].join(",");
const at = Date.parse("2026-12-04T13:00:00+08:00");
const csv = (...rows) => [header, ...rows].join("\r\n");
const content = {"content-type":"text/csv;charset=utf-8"};

// Model atomic slot/alarm writes and fresh structured-cloned storage reads.
function mockStorage() {
  const data = new Map();
  const storage = {
    data, alarm:null,
    get:key => structuredClone(data.get(key)),
    put:(key,value) => data.set(key, structuredClone(value)),
    async transaction(fn) {
      const pending = new Map(data);
      let alarm = storage.alarm;
      await fn({get:key => structuredClone(pending.get(key)), put:(key,value) => pending.set(key,structuredClone(value)),
        delete:key => pending.delete(key), setAlarm:t => { alarm = t; }});
      if (storage.failTransaction) throw Error("Storage write unavailable");
      data.clear();
      for (const [key,value] of pending) data.set(key,value);
      storage.alarm = alarm;
    }
  };
  return storage;
}

test("New Taipei skips ambiguous observations, restores the same valid municipal read, and preserves retry-after across restarts", async () => {
  const rows = csv(
    fix("234078","A","2026/12/04 12:55:00"),
    fix("234081","B","2026/12/04 12:56:00"),
    fix("234078","OLD","2026/12/04 12:20:00"),
    fix("234078","AMBIG","2026/12/04 12:59:00"),
    fix("234079","AMBIG","2026/12/04 12:59:00"),
    fix("234080","FUTURE","2026/12/04 16:00:00")
  );
  assert.equal(ntpcFleet(rows,at).get("234078").length,2);
  assert.throws(() => ntpcFleet('wrong,columns',at));
  assert.throws(() => ntpcFleet(header + '\n"partial',at));
  let now = at, reads = 0;
  const storage = mockStorage();
  const fetcher = () => {
    reads++;
    return reads === 1 ? new Response(rows,{headers:content}) : new Response(null,{status:429,headers:{"Retry-After":"1250"}});
  };
  const warm = {};
  const read = (state, route) => readNtpcRoute(state,storage,route,fetcher,() => now);
  let response = await read(warm,"234078");
  assert.equal(response.status,200);
  assert.equal(response.body.state, "ambiguous");
  assert.deepEqual(response.body.vehicles, []);
  assert.deepEqual((await read(warm,"234081")).body.vehicles,[{plate:"B",lat:25,lon:121.5,observed_at:"2026-12-04T12:56:00+08:00"}]);
  assert.deepEqual((await read(warm,"234079")).body.vehicles,[]);
  assert.deepEqual(await read({},"234078"), response);
  assert.deepEqual(await read({},"234081"), await read(warm,"234081"));
  assert.equal(storage.alarm,at+300000);
  assert.equal(reads,1);
  now += 300000;
  assert.deepEqual(await read(warm,"234078"),{status:429,retry:1250});
  now += 60000;
  assert.deepEqual(await read({},"234078"),{status:429,retry:1190});
  assert.equal(reads,2);
  assert.deepEqual([...storage.data.values()],[{until:at+300000+1250000,status:429}]);
});

test("Worker shares one authorized download across route viewers", {timeout:30000}, async () => {
  const origin = "https://elise.test";
  const pilot = {source:"new-taipei-truck-positions", url:NTPC_FEED,
    routes:["234078","234079"],status:"test_origin_only",verified_origin:""};
  let policy = pilot;
  const calls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:[{type:"ESModule",path:"worker.mjs",contents:await readFile("target/cloudflare-test/worker.js","utf8")}],
    name:"fleet-test",compatibilityDate:"2026-11-29",bindings:{NEW_TAIPEI_APP_ORIGIN:origin},
    durableObjects:{NEW_TAIPEI_FLEET:{className:"NewTaipeiFleet",useSQLite:true}},
    serviceBindings:{ASSETS:request => {
      assert.equal(request.url, origin + "/data/new-taipei-relay.json");
      return policy ? Response.json(policy) : new Response(null,{status:404});
    }},
    outboundService: req => {
      calls.push(req.url);
      assert.equal(req.headers.get("origin"),null);
      assert.equal(req.headers.get("cookie"),null);
      const taiwan = new Date(Date.now()+8*3600_000).toISOString().slice(0,19).replaceAll("-","/").replace("T"," ");
      // Exercise SQLite storage with a municipal download near its 512 KiB
      // ceiling, well beyond the 128 KiB limit of the legacy KV backend.
      const stale = Array.from({length:2500}, (_,i) =>
        ["299997","OLD-"+i,"2020/01/01 12:00:00", "road".repeat(39),121.5,25].join(","));
      const body = csv(fix("234078","TEST",taiwan),fix("234079","OTHER",taiwan),...stale);
      assert.ok(Buffer.byteLength(body) > 500_000 && Buffer.byteLength(body) <= 512*1024);
      return new Response(body,{headers:content});
    },
  }));
  const path="/api/trucks/new-taipei/";
  try {
    assert.equal((await mf.dispatchFetch(origin+path+"234078",{headers:{origin:"https://elsewhere.test"}})).status,403);
    assert.equal((await mf.dispatchFetch("https://elsewhere.test"+path+"234078")).status,403);
    assert.equal((await mf.dispatchFetch(origin+path+"234078?url=x")).status,400);
    assert.equal((await mf.dispatchFetch(origin+path+"234078",{method:"POST"})).status,405);
    assert.equal((await mf.dispatchFetch(origin+path+"bad")).status,400);
    assert.equal((await mf.dispatchFetch(origin+path+"234080")).status,404);
    for (const disabled of [null,{}, {...pilot,status:"disabled"}, {...pilot,source:"unreviewed"},
      {...pilot,url:"https://example.test/csv"}, {...pilot,status:"verified",verified_origin:"https://elsewhere.test"}]) {
      policy = disabled;
      assert.equal((await mf.dispatchFetch(origin+path+"234078")).status,503);
    }
    assert.equal(calls.length,0);
    policy = pilot;
    const [first,second] = await Promise.all(["234078","234079"].map(id=>mf.dispatchFetch(origin+path+id)));
    assert.equal(first.status,200, JSON.stringify({calls,reply:await first.clone().text()})); assert.equal(second.status,200);
    assert.deepEqual((await first.json()).vehicles.map(x=>x.plate),["TEST"]);
    assert.deepEqual((await second.json()).vehicles.map(x=>x.plate),["OTHER"]);
    await mf.unsafeEvictDurableObject("fleet-test","NewTaipeiFleet",{name:"municipal-fleet"});
    const restored = await (await mf.dispatchFetch(origin+path+"234078")).json();
    assert.deepEqual(restored.vehicles.map(v=>v.plate),["TEST"]);
    assert.equal(restored.previous_report,undefined);
    assert.deepEqual(calls,[NTPC_FEED]);
    policy = {...pilot,status:"verified",verified_origin:origin,routes:["234078"]};
    assert.equal((await mf.dispatchFetch(origin+path+"234078")).status,200);
    assert.equal((await mf.dispatchFetch(origin+path+"234079")).status,404);
    assert.equal((await mf.dispatchFetch(origin+path+"fleet")).status,503);
    policy = {...pilot, fleet_map:{status:"verified",verified_origin:origin}};
    const fleet = await (await mf.dispatchFetch(origin+path+"fleet")).json();
    assert.equal(fleet.source,"new-taipei-truck-positions");
    assert.deepEqual(fleet.vehicles.map(v=>[v.id,v.route,v.address]).sort(),[
      ["OTHER","234079",'road, with "quotes"'],["TEST","234078",'road, with "quotes"']]);
    assert.ok(fleet.vehicles.every(v => Number.isFinite(v.when)));
    assert.equal((await mf.dispatchFetch(origin+path+"fleet?route=234079")).status,400);
    assert.equal((await mf.dispatchFetch(origin+path+"fleet",{headers:{"Sec-Fetch-Site":"cross-site"}})).status,403);
    policy = {...policy, status:"disabled", routes:[]};
    assert.equal((await mf.dispatchFetch(origin+path+"fleet")).status,200);
    assert.equal((await mf.dispatchFetch(origin+path+"234078")).status,503);
    policy = {};
    assert.equal((await mf.dispatchFetch(origin+path+"234078")).status,503);
    assert.deepEqual(calls,[NTPC_FEED]);
  } finally { await mf.dispose(); }
});

test("the next reader can use a prior unique fleet observation without another municipal request", async () => {
  let now = at, reads = 0;
  let lines;
  const state = {}, storage = mockStorage();
  const allowed = ["234078", "234079"];
  const read = route => readNtpcRoute(state, storage, route, () => {
    reads++;
    return new Response(csv(...lines), {headers: content});
  }, () => now, allowed);
  lines = [fix("234078", "A", "2026/12/04 13:00:00"), fix("234079", "B", "2026/12/04 13:00:00")];
  assert.equal((await read("234078")).body.previous_report, undefined);
  now += 300000;
  lines = [fix("234079", "B", "2026/12/04 13:05:00")];
  const warmed = (await read("234079")).body;
  assert.equal(warmed.previous_report.route_id, "234079");
  assert.equal(warmed.previous_report.vehicles[0].observed_at, "2026-12-04T13:00:00+08:00");
  assert.equal(warmed.vehicles[0].observed_at, "2026-12-04T13:05:00+08:00");
  assert.equal((await read("234078")).body.previous_report, undefined);
  assert.equal(reads, 2);
  assert.deepEqual([...storage.data.keys()], ["gate"]);
  assert.ok(!new TextDecoder().decode(storage.get("gate").slot.bytes).includes("13:00:00"));
  now += 300000;
  lines = [fix("234079", "X", "2026/12/04 13:10:00")];
  assert.equal((await read("234079")).body.previous_report, undefined);
  now += 300000;
  lines = [fix("234079", "X", "2026/12/04 13:15:00"), fix("234078", "X", "2026/12/04 13:15:00")];
  assert.equal((await read("234079")).body.state, "ambiguous");
  now += 300000;
  lines = [fix("234079", "X", "2026/12/04 13:20:00")];
  assert.equal((await read("234079")).body.previous_report, undefined);
});

test("delayed cleanup preserves a newer slot; expiry and failed writes never repeat a city read", async () => {
  const storage = mockStorage(), state = {};
  let now = at, reads = 0, invalid = false;
  const read = (cache=state) => readNtpcRoute(cache,storage,"234078",() => {
    reads++;
    if (invalid) return new Response("wrong,headers", {headers:content});
    const stamp = new Date(now+8*3600000).toISOString().slice(0,19).replaceAll("-","/").replace("T"," ");
    return new Response(csv(fix("234078","A",stamp)),{headers:content});
  },() => now);
  const first = await read();
  assert.equal(first.status,200);
  const firstSlot = storage.get("gate").slot;
  now += 300000;
  const second = await read();
  assert.equal(second.body.previous_report.retrieved_at,first.body.retrieved_at);
  await expireFleetSnapshot(state,storage,()=>now);
  assert.equal(storage.alarm,at+600000);
  const cold = (await read({})).body;
  assert.deepEqual(cold.vehicles,second.body.vehicles);
  assert.equal(cold.previous_report,undefined);
  assert.equal(cold.retrieved_at,second.body.retrieved_at);
  // A saved value from the previous window cannot satisfy the current reservation.
  const secondGate = storage.get("gate");
  storage.put("gate",{...secondGate,slot:firstSlot});
  assert.deepEqual(await read({}),{status:503,retry:300});
  storage.put("gate",secondGate);
  assert.equal(reads,2);

  now += 300000;
  storage.failTransaction = true;
  await assert.rejects(expireFleetSnapshot(state,storage,()=>now),/Storage write/);
  assert.deepEqual(storage.get("gate"),secondGate);
  storage.failTransaction = false;
  await expireFleetSnapshot(state,storage,()=>now);
  assert.equal(storage.get("gate"),undefined);
  assert.equal(reads,2);

  // A failed atomic slot/alarm commit leaves the in-flight reservation intact.
  storage.failTransaction = true;
  assert.equal((await read()).status,200);
  assert.deepEqual(storage.get("gate"),{until:now+300000,status:503});
  assert.deepEqual(await read({}),{status:503,retry:300});
  assert.equal(reads,3);
  storage.failTransaction = false;
  now += 300000;
  invalid = true;
  assert.deepEqual(await read({}),{status:503,retry:300});
  await expireFleetSnapshot({},storage,()=>now);
  assert.deepEqual(await read({}),{status:503,retry:300});
  assert.equal(reads,4);
});

test("a restored report still expires on the original device clock", async () => {
  const storage = mockStorage();
  let now = at;
  const read = (cache,fetcher) => readNtpcRoute(cache,storage,"234078",fetcher,()=>now);
  const start = await read({},() => new Response(csv(fix("234078","A","2026/12/04 12:50:01")),{headers:content}));
  assert.equal(start.body.state,"reporting");
  now += 2000;
  const cold = await read({},() => assert.fail("unexpected municipal fetch"));
  assert.equal(cold.body.state,"stale");
  assert.deepEqual(cold.body.vehicles,[]);
  assert.equal(cold.body.retrieved_at,start.body.retrieved_at);
});
