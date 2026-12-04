// A valid HTTP image can still be blocked by its publisher when embedded in the app.
import { readFile, writeFile, rename } from "node:fs/promises";
import { withChrome } from "./weekly_recycling_browser.mjs";

const origin = "https://elise-wait.chosenconcept.workers.dev";
const hosts = {taoyuan: "recycle.tyoem.gov.tw", taichung: "recycle.epb.taichung.gov.tw"};
const statePath = "data/weekly/municipal-photo-display.json";
const report = process.argv[3];
if (process.argv[2] !== "--report" || !report) throw Error("Expected --report PATH");
const sources = {};
let state = {};
try {
  state = JSON.parse(await readFile(statePath, "utf8").catch(e => { if (e.code === "ENOENT") return "{}"; throw e; }));
  await withChrome(async (command, evaluate) => {
    const nav = await command("Page.navigate", {url: origin + "/"});
    if (nav.errorText) throw Error(nav.errorText);
    const loaded = await evaluate(`(async () => {
      for(let attempt=0; attempt<150; attempt++) {
        if (location.origin === ${JSON.stringify(origin)} && document.getElementById("query")) return true;
        await new Promise(resolve => setTimeout(resolve,100));
      }
      return false;
    })()`);
    if (!loaded) throw Error("Production app failed to load");
    for (const [area, host] of Object.entries(hosts)) {
      const health = JSON.parse(await readFile("data/weekly/municipal-photos-" + area + ".json", "utf8"));
      const urls = Object.keys(health).filter(url => health[url].status === "ok").sort();
      const sample = [...new Set([urls[0], urls[Math.floor(urls.length / 2)], urls.at(-1)])];
      if (!urls.length || sample.some(u => new URL(u).origin !== "https://" + host))
        throw Error("Missing or unexpected sample for " + area);
      const visible = await evaluate(`Promise.all(${JSON.stringify(sample)}.map(async url => {
        const image = new Image();
        image.src = url;
        const timeout = new Promise(resolve => setTimeout(() => resolve(false), 14000));
        try { return await Promise.race([timeout, image.decode().then(() => image.naturalWidth > 0 && image.naturalHeight > 0)]); }
        catch { return false; }
      }))`);
      const count = visible.filter(Boolean).length;
      state[area] = {inline: count === sample.length};
      sources[area] = {status: state[area].inline ? "checked" : "failed",
        count, detail: count + "/" + sample.length + " original images displayed from the app origin", sample, visible};
    }
  });
  const tmp = statePath + ".tmp";
  await writeFile(tmp, JSON.stringify(state, null, 2) + "\n");
  await rename(tmp, statePath);
} catch (error) {
  sources.browser = {status: "failed", detail: error.message};
}
await writeFile(report, JSON.stringify({checked_at: new Date().toISOString(), sources}, null, 2) + "\n");
if (Object.values(sources).some(v => v.status === "failed")) process.exitCode = 1;
