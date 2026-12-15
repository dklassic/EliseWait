import {spawn} from "node:child_process";
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {dirname, join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {EDITION_POINTER_SCHEMA, MAX_EDITION_REFERENCES, editionIdPattern, readPublishedManifest,
  validatePackUrl, verifyPackBytes} from "./mobile-editions.mjs";

const read = async path => JSON.parse(await readFile(path));

function nextPointer(previous, id, retain) {
  const earlier = previous?.editions ?? [];
  const retained = new Set(retain ?? earlier.filter(ref => ref.retained === true).map(ref => ref.id));
  const candidates = [...new Set([id, ...earlier.map(ref => ref.id).filter(value => editionIdPattern.test(value))])];
  if (retained.size >= MAX_EDITION_REFERENCES ||
      [...retained].some(retainedId => !candidates.includes(retainedId))) {
    throw Error("Retain at most four edition IDs from the current pointer or the edition being published.");
  }
  const protectedIds = new Set([id, ...retained]);
  const recent = candidates.filter(candidate => !protectedIds.has(candidate)).slice(0, MAX_EDITION_REFERENCES - protectedIds.size);
  const included = new Set([...protectedIds, ...recent]);
  const editions = candidates.filter(candidate => included.has(candidate)).map(candidate => ({
    id: candidate,
    url: `${candidate}/manifest.json`,
    ...(retained.has(candidate) ? {retained: true} : {}),
  }));
  return {schema: EDITION_POINTER_SCHEMA, editions};
}

export async function publishEdition(staging, id, store, {retain} = {}) {
  if (!editionIdPattern.test(id)) throw Error("Invalid edition ID");
  const manifestName = `${id}/manifest.json`;
  const bytes = await readFile(join(staging, manifestName));
  const body = readPublishedManifest(bytes, id);
  const previous = await store.getPointer();
  const pointer = nextPointer(previous, id, retain);
  for (const pack of Object.values(body.packs)) {
    validatePackUrl(pack);
    const data = await readFile(join(staging, pack.url));
    verifyPackBytes(pack, data);
    await store.put(pack.url, data);
  }
  await store.put(manifestName, bytes);
  const serialized = JSON.stringify(pointer);
  if (JSON.stringify(previous) !== serialized) await store.put("current.json", Buffer.from(serialized));
}

export function directoryStore(path) {
  return {
    async getPointer() {
      try { return await read(join(path, "current.json")); }
      catch (error) { if (error.code !== "ENOENT") throw error; return null; }
    },
    async put(key, bytes) {
      const file = join(path, key);
      await mkdir(dirname(file), {recursive: true});
      const temporary = file + "." + randomUUID() + ".pending";
      try {
        await writeFile(temporary, bytes, {flag: "wx"});
        await rename(temporary, file);
      } finally {
        await rm(temporary, {force: true});
      }
    },
  };
}

function r2Store(bucket, scratch) {
  if (!/^[a-z0-9-]+$/.test(bucket)) throw Error("Invalid R2 bucket name");
  async function command(action, key, file) {
    const child = spawn("npx", ["--no-install", "wrangler", "r2", "object", action, `${bucket}/${key}`,
      "--file", file, "--remote"], {stdio: "inherit"});
    await new Promise((ok, fail) => {
      child.on("error", fail);
      child.on("exit", status => status === 0 ? ok() : fail(Error(`R2 ${action} failed for ${key}`)));
    });
  }
  return {
    async getPointer() {
      // Supply the current pointer captured immediately before publication. The
      // operator serializes publication and rollback against one bucket.
      return process.env.ELISE_PRIOR_POINTER ? read(process.env.ELISE_PRIOR_POINTER) : null;
    },
    async put(key, bytes) {
      const file = join(scratch, "upload");
      await writeFile(file, bytes);
      try { await command("put", key, file); }
      finally { await rm(file, {force: true}); }
    },
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [staging, type, destination, requested] = process.argv.slice(2);
  if (!staging || !["directory", "r2"].includes(type) || !destination)
    throw Error("usage: node scripts/publish-mobile-edition.mjs STAGING directory|r2 DESTINATION [EDITION_ID]");
  const id = requested ?? (await read(join(staging, "current.json"))).editions[0].id;
  const setting = process.env.ELISE_RETAINED_EDITIONS;
  const retain = setting === undefined ? undefined : setting === "" ? [] : setting.split(",");
  if (type === "directory") {
    await publishEdition(staging, id, directoryStore(destination), {retain});
  } else {
    await mkdir("target", {recursive: true});
    const scratch = await mkdtemp("target/edition-publication-");
    try {
      await publishEdition(staging, id, r2Store(destination, scratch), {retain});
    } finally {
      await rm(scratch, {recursive: true, force: true});
    }
  }
}
