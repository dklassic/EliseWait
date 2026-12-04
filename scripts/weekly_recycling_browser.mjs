// Check the public release with the same headless Chrome used by the browser tests.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const origin = "https://elise-wait.chosenconcept.workers.dev";
const names = ["檯燈", "LED檯燈", "大理石桌、石桌、大理石椅"];
const json = async file => JSON.parse(await readFile(file, "utf8"));

export function awaitingFirstDeployment(guide, thumbnailState, previouslyVerified, now) {
  if (!guide.areas?.some(area => area.id === "new-taipei") || !guide.revision)
    throw Error("The deployed guide has no New Taipei area or version");
  if (guide.areas.find(area => area.id === "new-taipei").item_catalog) return false;
  const pins = Object.values(thumbnailState);
  if (!previouslyVerified && pins.length === 2 && pins.every(pin => !pin.verified_deployment &&
    pin.status === "pending_deployment" && now - Date.parse(pin.pending_since) < 7 * 86_400_000)) return true;
  throw Error("The deployed guide is missing its New Taipei item catalog");
}

export async function withChrome(run) {
  const profile = await mkdtemp(join(tmpdir(), "new-taipei-weekly-browser-"));
  const chrome = process.env.CHROME_BIN || (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
  const browser = spawn(chrome, ["--headless", "--disable-gpu", "--disable-background-networking",
    "--disable-dev-shm-usage", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
    "--user-data-dir=" + profile, ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], {stdio:"ignore"});
  const closed = once(browser, "close").catch(() => {});
  let connection;
  try {
    await once(browser, "spawn");
    const deadline = Date.now() + 15000;
    let port;
    while (!port && Date.now() < deadline && browser.exitCode === null) {
      port = await readFile(join(profile, "DevToolsActivePort"), "utf8").then(v => v.split("\n")[0], () => "");
      if (!port) await delay(50);
    }
    if (!port) throw Error("Chrome did not start its local debugging port");
    const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list", {signal:AbortSignal.timeout(5000)})).json();
    const page = targets.find(target => target.type === "page");
    if (!page) throw Error("Chrome has no page target");
    connection = new WebSocket(page.webSocketDebuggerUrl);
    await once(connection, "open", {signal:AbortSignal.timeout(5000)});
    let id = 0;
    async function command(method, params) {
      const request = ++id;
      const signal = AbortSignal.timeout(30000);
      connection.send(JSON.stringify({ id: request, method, params }));
      while (true) {
        const [event] = await once(connection, "message", {signal});
        const response = JSON.parse(event.data);
        if (response.id !== request) continue;
        if (response.error) throw Error(response.error.message);
        return response.result;
      }
    }
    async function evaluate(expression) {
      const {result, exceptionDetails} = await command("Runtime.evaluate", {expression, awaitPromise:true, returnByValue:true});
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    }
    await run(command, evaluate);
  } finally {
    connection?.close();
    browser.kill();
    await closed;
    await rm(profile, {recursive:true, force:true, maxRetries:5, retryDelay:100});
  }
}

// Runs in the resident-facing web page, including its image policy and route handling.
async function inspectCard(entry) {
  async function until(check, label) {
    const deadline = Date.now() + 15000;
    while (!check()) {
      if (Date.now() > deadline) throw Error("Timed out waiting for " + label);
      await new Promise(done => setTimeout(done, 40));
    }
  }
  await until(() => document.querySelector("#query") && !document.querySelector("#query").disabled, "item search");
  const input = document.querySelector("#query");
  input.value = entry.name;
  input.dispatchEvent(new Event("input", {bubbles:true}));
  await until(() => document.querySelector("#matches [data-item]"), entry.name);
  document.querySelector("#matches [data-item]").click();
  await until(() => document.querySelector("#answer .reference-photos") || document.querySelector("#answer [data-condition]"), "photo card");
  const condition = [...document.querySelectorAll("#answer [data-condition]")].find(b => b.textContent.includes(entry.name));
  condition?.click();
  await until(() => document.querySelector("#answer .reference-photos"), "reference photos");
  const panel = document.querySelector("#answer .reference-photos");
  const links = [...panel.querySelectorAll("figcaption a")].map(a => a.href);
  if (JSON.stringify(links) !== JSON.stringify(entry.urls)) throw Error("Original image links differ in number, identity, or order");
  const images = [...panel.querySelectorAll("img")];
  if (images.length !== (entry.thumbnail ? 1 : 0)) throw Error("Unexpected number of inline images");
  if (!document.querySelector("#answer .disposal-instruction")?.textContent) throw Error("Missing disposal instructions");
  for (const image of images) {
    if (new URL(image.src).origin !== location.origin || new URL(image.src).pathname !== entry.thumbnail || !image.alt.includes(entry.name))
      throw Error("The city thumbnail, variant, or image description is incorrect");
    image.scrollIntoView();
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight || image.hidden) throw Error("The thumbnail failed to display");
  }
  return {links, decoded:images.map(img => [img.naturalWidth, img.naturalHeight])};
}

export async function checkCards(base, entries, checkOriginals = true) {
  const results = {};
  await withChrome(async (command, evaluate) => {
    const {errorText} = await command("Page.navigate", {url: base + "/#guide?area=new-taipei&lang=zh-Hant-TW"});
    if (errorText) throw Error(errorText);
    for (const entry of entries) {
      try {
        const checked = await evaluate("(" + inspectCard + ")(" + JSON.stringify(entry) + ")");
        results[entry.name] = {status:"checked", count:checked.links.length, ...checked};
      } catch (error) {
        results[entry.name] = {status:"failed", detail:error.message};
      }
    }
    if (checkOriginals) for (const entry of entries) {
      const result = results[entry.name];
      if (result.status !== "checked") continue;
      try {
        result.opened = [];
        for (const url of result.links) {
          if (new URL(url).origin !== "https://recycle.ntpc.gov.tw") throw Error("Unexpected original photo host");
          const nav = await command("Page.navigate", {url, referrer:base + "/"});
          if (nav.errorText) throw Error(nav.errorText);
          const decoded = await evaluate(`(async () => {
            const image = document.images[0];
            if (!document.contentType.startsWith("image/") || !image) throw Error("The original did not open as an image");
            await image.decode();
            return image.naturalWidth > 0 && image.naturalHeight > 0;
          })()`);
          if (!decoded) throw Error("Chrome could not decode " + url);
          result.opened.push(url);
        }
      } catch (error) {
        result.status = "failed";
        result.detail = "Original photo navigation: " + error.message;
      }
    }
  });
  return results;
}

async function weekly(reportPath) {
  const marker = "data/weekly/new-taipei-recycling-browser.json";
  const now = new Date();
  let sources;
  try {
    const response = await fetch(origin + "/data/guide.json", {signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error("Deployed guide HTTP " + response.status);
    const guide = await response.json();
    const previous = await json(marker).catch(error => { if (error.code !== "ENOENT") throw error; });
    const health = await json("data/weekly/new-taipei-recycling-photos.json");
    if (awaitingFirstDeployment(guide, health.thumbnails, previous?.first_verified, now.getTime())) {
      sources = {release:{status:"pending_deployment", detail:"The deployed release " + guide.revision + " predates the catalog."}};
    } else {
      const {records} = await json("data/snapshots/new-taipei-recycling-items.json");
      const {thumbnails} = await json("data/new-taipei-recycling-thumbnails.json");
      const entries = names.map((name, i) => {
        const row = records.find(r => r.name === name);
        if (row?.photos?.length !== (i === 2 ? 3 : 1)) throw Error("Review the expected source photos for " + name);
        const thumbnail = i === 2 ? null : thumbnails[row.photos[0]]?.path;
        if (i < 2 && !thumbnail) throw Error("Review the expected thumbnail for " + name);
        return {name, urls:row.photos, thumbnail};
      });
      sources = await checkCards(origin, entries);
      if (!Object.values(sources).some(r => r.status === "failed") && !previous?.first_verified)
        await writeFile(marker, JSON.stringify({origin, first_verified:now.toISOString(), revision:guide.revision}, null, 2) + "\n");
    }
  } catch (error) {
    sources = {release:{status:"failed", detail:error.message}};
  }
  await writeFile(reportPath, JSON.stringify({checked_at:now.toISOString(), sources}, null, 2) + "\n");
  if (Object.values(sources).some(r => r.status === "failed")) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] !== "--report") throw Error("Expected --report PATH");
  await weekly(process.argv[3]);
}
