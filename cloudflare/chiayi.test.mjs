import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {CHIAYI_FEED, CHIAYI_PATH, readChiayiFleet} from "./chiayi.mjs";
import {observations, permitted} from "../crates/trash-web/static/gps.js";

const real = {CarNo:"KEH-0912", CarName:"16", Caption:"嘉義市西區 光路里", With_Recycle_Truck:"有",
  LastUpdate:"2026-12-04 14:29:41", car_x:23.459902, car_y:120.442642};
const now = Date.parse("2026-12-04T14:33:46+08:00");
const adapter = "chiayi_city_positions";

test("Chiayi municipal rows preserve the device clock and service number through the relay", async () => {
  let time = now, reads = 0;
  const saved = new Map(), cache = {};
  const storage = {get:key => structuredClone(saved.get(key)), put:(key,value) => saved.set(key,structuredClone(value)),
    transaction:fn=>fn(storage), setAlarm:t=>{storage.alarm=t;}};
  const read = () => readChiayiFleet(cache,storage,async url => {
    assert.equal(url,CHIAYI_FEED);
    if (++reads > 1) return new Response(null,{status:429,headers:{"Retry-After":"950"}});
    return Response.json([real, {...real,CarNo:"OLD",LastUpdate:"2026-12-04 12:29:41"},
      {...real,CarNo:"BAD",LastUpdate:"2026-11-31 14:29:41"}, {...real,CarNo:"BADPOINT",car_y:"120x"}]);
  }, () => time);
  const result = await read();
  assert.equal(result.status,200);
  const rows = observations(result.body,adapter);
  assert.deepEqual(rows,[{id:real.CarNo, route:"16", lat:real.car_x, lon:real.car_y,
    address:real.Caption, when:Date.parse("2026-12-04T14:29:41+08:00")}]);
  assert.deepEqual(observations([real,{...real,car_x:23.55}],adapter),[]);
  assert.throws(()=>observations({source:"wrong",vehicles:rows},adapter));
  assert.deepEqual((await read()).body,result.body);
  const cold = await readChiayiFleet({},storage,() => assert.fail(),() => time);
  assert.deepEqual(cold,result);
  assert.equal(storage.alarm,now+300000);
  assert.deepEqual([...saved.keys()],["gate"]);
  const retained = JSON.parse(new TextDecoder().decode(saved.get("gate").slot.bytes));
  assert.deepEqual(retained,{vehicles:rows});
  assert.equal(reads,1);
  time += 300000;
  assert.deepEqual(await read(),{status:429,retry:950});
  assert.equal(reads,2);
});

test("city client can poll only the fixed same-origin path with an approved origin and cadence", () => {
  const page = new URL("https://elise.example");
  const config = {adapter,url:CHIAYI_PATH,hosts:["cleaner.web.cycepb.gov.tw"],status:"verified",
    verified_origin:page.origin,min_interval_seconds:300};
  assert.ok(permitted(config,page));
  for (const overrides of [{url:CHIAYI_FEED},{url:CHIAYI_PATH+"?q=x"},{verified_origin:"https://example.org"},
      {status:"test_origin_only"},{hosts:[]},{min_interval_seconds:299}]) assert.equal(permitted({...config,...overrides},page),false);
});

test("deployed Worker authorizes the city asset and shares the same five-minute read", async () => {
  const origin = "https://elise.test";
  let policy = {}, calls = 0;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules:[{type:"ESModule",path:"worker.mjs",contents:await readFile("target/cloudflare-test/worker.js","utf8")}],
    name:"chiayi-fleet-test",compatibilityDate:"2026-11-29",bindings:{CHIAYI_APP_ORIGIN:origin},
    durableObjects:{CHIAYI_FLEET:{className:"ChiayiFleet",useSQLite:true}},
    serviceBindings:{ASSETS:req => {
      assert.equal(req.url,origin+"/data/chiayi-city-relay.json");
      return Response.json(policy);
    }},
    outboundService:req => {
      calls++;
      assert.equal(req.url,CHIAYI_FEED);
      assert.equal(req.headers.get("cookie"),null);
      const taiwan = new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace("T"," ");
      return Response.json([{...real,LastUpdate:taiwan}]);
    },
  }));
  const url = origin+CHIAYI_PATH;
  try {
    assert.equal((await mf.dispatchFetch(url)).status,503);
    assert.equal((await mf.dispatchFetch(url,{method:"POST"})).status,405);
    assert.equal((await mf.dispatchFetch(url+"?upstream=test")).status,400);
    assert.equal((await mf.dispatchFetch(url,{headers:{origin:"https://elsewhere.test"}})).status,403);
    assert.equal(calls,0);
    policy = {source:"chiayi-city-truck-positions",url:CHIAYI_FEED,status:"test_origin_only"};
    const [a,b] = await Promise.all([mf.dispatchFetch(url),mf.dispatchFetch(url)]);
    assert.equal(a.status,200); assert.equal(a.headers.get("cache-control"),"no-store");
    assert.equal(b.status,200); assert.equal(calls,1);
    const [first, shared] = await Promise.all([a.json(), b.json()]);
    assert.deepEqual(first.vehicles.map(v=>v.id),["KEH-0912"]);
    assert.deepEqual(shared,first);
    await mf.unsafeEvictDurableObject("chiayi-fleet-test","ChiayiFleet",{name:"municipal-fleet"});
    const restored = await mf.dispatchFetch(url);
    assert.equal(restored.status,200);
    assert.deepEqual(await restored.json(),shared);
    assert.equal(calls,1);
  } finally { await mf.dispose(); }
});
