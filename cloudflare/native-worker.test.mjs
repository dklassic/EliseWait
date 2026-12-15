import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {Miniflare, convertV4MiniflareOptions} from "miniflare";
import {bucket} from "./bucket.mjs";

test("bundled Worker registers native installations, authenticates mutations and returns a public tap destination", {timeout:30000}, async () => {
  const pair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"}, true, ["sign","verify"]);
  const pem = "-----BEGIN PRIVATE KEY-----\n" + Buffer.from(await crypto.subtle.exportKey("pkcs8",pair.privateKey)).toString("base64")
    + "\n-----END PRIVATE KEY-----";
  const sends = [];
  const stop = "worker-native-test-stop";
  const pickup = (Math.ceil(Date.now()/60000) + 2)*60;
  const clock = new Date((pickup + 28800)*1000).toISOString().slice(11,16);
  const options = {
    modules: [
      {type:"ESModule",path:"worker.mjs",contents:await readFile("target/cloudflare-test/worker.js","utf8")},
      {type:"ESModule",path:"entry.mjs",contents:`
        import worker, {NativeInstallation as Installation} from "./worker.mjs";
        export class NativeInstallation extends Installation {
          async fire(id) {
            const key = "job:" + id;
            const job = await this.ctx.storage.get(key);
            await this.ctx.storage.put(key, {...job,due:0});
            await this.alarm();
            return {job: await this.ctx.storage.get(key)};
          }
        }
        export default {fetch(request, env) {
          const url = new URL(request.url);
          if (url.pathname === "/replay") return env.NATIVE_INSTALLATIONS.getByName(url.searchParams.get("installation"))
            .fire(url.searchParams.get("job")).then(Response.json);
          return worker.fetch(request, env);
        }};
      `},
    ],
    scriptPath:"entry.mjs",
    compatibilityDate:"2026-12-01",
    bindings:{NATIVE_APNS:JSON.stringify({environment:"sandbox",key_id:"0123456789",team_id:"ABCDEFGHIJ",
      topic:"tw.elisewait.app",private_key:pem})},
    durableObjects:{NATIVE_INSTALLATIONS:{className:"NativeInstallation",useSQLite:true}},
    serviceBindings:{ASSETS: request=>{
      const path = new URL(request.url).pathname;
      if (path.endsWith("/calendar.json")) return Response.json({calendars:{taipei:{}}});
      if (path.endsWith("/stop-" + bucket(stop) + ".json")) return Response.json([{id:stop,addr:"Fixture stop",
        lat:25,lon:121,time:clock,days:{garbage:[1,2,3,4,5,6,7]}}]);
      return new Response(null,{status:404});
    }},
    outboundService:async request=>{
      sends.push(await request.json());
      return new Response(null,{status:200});
    },
  };
  // The first module is the user-facing entrypoint in v4.
  options.modules.reverse();
  const worker = new Miniflare(convertV4MiniflareOptions(options));
  const origin = "https://elise.test";
  const installation = "a0000000-0000-4000-8000-000000000001";
  const job = "a0000000-0000-4000-8000-000000000011";
  const path = origin + "/api/native/v1/installations/" + installation;
  const put = (tail,body,key="a") => worker.dispatchFetch(path+tail,{method:"PUT",
    body:JSON.stringify(body),headers:{Authorization:"Bearer "+key.repeat(64),"Content-Type":"application/json"}});
  try {
    const capabilities = await (await worker.dispatchFetch(origin + "/api/native/v1/capabilities")).json();
    assert.equal(capabilities.apns,true);
    assert.equal(capabilities.fcm,false);
    assert.equal((await put("",{platform:"apns",token:"0".repeat(64)})).status,200);
    assert.equal((await put("",{platform:"apns",token:"1".repeat(64)},"b")).status,401);
    const response = await put("/reminders/"+job,{kind:"stop",area:"taipei",stop,pickup,minutes:0,
      language:"en",weekly:false,request_id:"a0000000-0000-4000-8000-000000000021"});
    assert.equal(response.status,200,await response.text());
    const result = await (await worker.dispatchFetch(origin + "/replay?installation=" + installation + "&job=" + job)).json();
    assert.equal(sends.length,1,JSON.stringify(result));
    assert.equal(new URL(sends[0].url).pathname,"/open/taipei/stop/"+stop);
    assert.equal(sends[0].occurrence,job+":"+pickup);
    const items = await (await worker.dispatchFetch(path+"/reminders",{headers:{Authorization:"Bearer "+"a".repeat(64)}})).json();
    assert.equal(items.reminders.length,0);
  } finally { await worker.dispose(); }
});
