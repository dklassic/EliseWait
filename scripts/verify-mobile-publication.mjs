import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {EDITION_POINTER_SCHEMA, MAX_EDITION_REFERENCES, editionIdPattern, readPublishedManifest,
  validatePackUrl, verifyPackBytes} from "./mobile-editions.mjs";

// Match the bounds used by released native readers.
const maxManifest = 128 * 1024;
const maxPack = 25 * 1024 * 1024;

export async function verifyMobilePublication(origin, current, fallback = [], fetcher = fetch) {
  const base = new URL(origin);
  if (base.protocol !== "https:" || base.href !== base.origin + "/") throw Error("Expected an HTTPS origin.");
  if (![current, ...fallback].every(id => editionIdPattern.test(id))) throw Error("Expected valid edition IDs.");

  async function read(path, cache, limit) {
    const response = await fetcher(new URL(`/editions/${path}`, base), {
      redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (response.status !== 200) throw Error(`${path} returned HTTP ${response.status}.`);
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      throw Error(`${path} did not return JSON.`);
    }
    const directives = response.headers.get("cache-control")?.toLowerCase().split(",").map(value => value.trim());
    if (!directives?.includes(cache)) throw Error(`${path} is missing Cache-Control ${cache}.`);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > limit) throw Error(`${path} exceeded its byte limit.`);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, bytes);
  }

  const pointer = await read("current.json", "no-store", maxManifest);
  const {schema, editions} = JSON.parse(pointer);
  if (schema?.major !== EDITION_POINTER_SCHEMA.major || schema?.minor !== EDITION_POINTER_SCHEMA.minor ||
      !Array.isArray(editions) || editions.length < 1 || editions.length > MAX_EDITION_REFERENCES ||
      editions.some(ref => !editionIdPattern.test(ref?.id) || ref.url !== `${ref.id}/manifest.json`)) {
    throw Error("Invalid edition pointer.");
  }
  const ids = new Set(editions.map(ref => ref.id));
  if (ids.size !== editions.length) throw Error("Edition pointer lists the same edition twice.");
  if (editions[0].id !== current) throw Error(`Expected current edition ${current}, got ${editions[0].id}.`);
  for (const id of fallback) {
    if (!ids.has(id) || id === current) throw Error(`Expected fallback edition ${id} in the pointer.`);
  }

  const checkedPacks = new Map();
  const checkedEditions = [];
  for (const {id, url} of editions) {
    const manifest = readPublishedManifest(await read(url, "immutable", maxManifest), id);
    if (!manifest.packs?.sorting) throw Error(`${url} is missing its sorting pack.`);
    for (const pack of Object.values(manifest.packs)) {
      validatePackUrl(pack);
      if (!Number.isSafeInteger(pack.bytes) || pack.bytes < 1 || pack.bytes > maxPack) {
        throw Error(`${pack.url} declares an invalid byte length.`);
      }
      if (checkedPacks.has(pack.url)) {
        if (checkedPacks.get(pack.url) !== pack.bytes) throw Error(`${pack.url} declares conflicting byte lengths.`);
      } else {
        verifyPackBytes(pack, await read(pack.url, "immutable", pack.bytes));
        checkedPacks.set(pack.url, pack.bytes);
      }
    }
    checkedEditions.push({id, sourceRevision: manifest.source_revision});
  }
  if (!pointer.equals(await read("current.json", "no-store", maxManifest))) {
    throw Error("Edition pointer changed during verification. Recheck the published edition IDs.");
  }
  return {editions: checkedEditions, packs: checkedPacks.size};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [origin, current, ...fallback] = process.argv.slice(2);
  try {
    if (!origin || !current) throw Error("Usage: node scripts/verify-mobile-publication.mjs HTTPS_ORIGIN CURRENT_ID [FALLBACK_ID ...]");
    console.log(JSON.stringify(await verifyMobilePublication(origin, current, fallback), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
