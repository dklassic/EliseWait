import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const [device, app, editions] = process.argv.slice(2);
if (!device || !app || !editions) {
  throw Error("Usage: node scripts/stage-ios-performance-fixture.mjs SIMULATOR APP EDITIONS");
}

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const pointer = JSON.parse(await readFile(join(editions, "current.json")));
const {id, url} = pointer.editions[0];
if (!/^[a-f0-9]{64}$/.test(id) || url !== `${id}/manifest.json`) {
  throw Error("Invalid current edition reference");
}
const manifestBytes = await readFile(join(editions, url));
const manifest = JSON.parse(manifestBytes);
if (manifest.id !== id) throw Error("Edition manifest does not match current pointer");
const packs = await Promise.all(["sorting", "region-taipei", "region-taichung"].map(async key => {
  const descriptor = manifest.packs[key];
  if (!descriptor || !/^[a-f0-9]{64}$/.test(descriptor.sha256) || descriptor.url !== `packs/${descriptor.sha256}.json`) {
    throw Error(`Invalid pack descriptor for ${key}`);
  }
  const bytes = await readFile(join(editions, descriptor.url));
  if (bytes.length !== descriptor.bytes || sha256(bytes) !== descriptor.sha256) {
    throw Error(`Pack ${key} failed verification`);
  }
  return [descriptor.sha256, bytes];
}));

execFileSync("xcrun", ["simctl", "install", device, app]);
const container = execFileSync("xcrun", ["simctl", "get_app_container", device, "tw.elisewait.app", "data"],
  {encoding: "utf8"}).trim();
const store = join(container, "Library", "Application Support", "Editions");
const active = join(store, "active.json");
const existing = await readFile(active).catch(error => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
if (existing && !existing.equals(manifestBytes)) throw Error("Use a dedicated test simulator without an active edition");
await mkdir(join(store, "packs"), {recursive: true});
await Promise.all(packs.map(([hash, bytes]) => writeFile(join(store, "packs", hash), bytes)));
await writeFile(active, manifestBytes);
console.log(`Staged ${id} with sorting, Taipei and Taichung packs`);
