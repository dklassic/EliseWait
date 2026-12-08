import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile, rename} from "node:fs/promises";
import {join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {sortingData} from "./mobile-sorting.mjs";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export const EDITION_POINTER_SCHEMA = Object.freeze({major: 1, minor: 0});
export const MAX_EDITION_REFERENCES = 5;
export const editionIdPattern = /^[a-f0-9]{64}$/;
const encode = object => Buffer.from(JSON.stringify(object));
const read = async path => JSON.parse(await readFile(path));
const slug = /^[a-z0-9-]+$/;

export function readPublishedManifest(bytes, expectedId) {
  const {id, ...body} = JSON.parse(bytes);
  if (id !== expectedId || digest(encode(body)) !== id) throw Error("Manifest ID mismatch");
  if (!bytes.equals(encode({...body, id}))) throw Error("Manifest must use the v1 publisher format.");
  return body;
}

export function validatePackUrl(pack) {
  if (!editionIdPattern.test(pack.sha256) || pack.url !== `packs/${pack.sha256}.json`)
    throw Error("Invalid immutable pack URL");
}

export function verifyPackBytes(pack, data) {
  if (data.length !== pack.bytes || digest(data) !== pack.sha256) throw Error(`Pack corrupt: ${pack.url}`);
}

export async function buildEditions(release, destination = join(release, "editions")) {
  const guide = await read(join(release, "data/guide.json"));
  const snapshotDirectory = join(release, "data/snapshots");
  const snapshots = await read(join(snapshotDirectory, "catalog.json"));
  const sourceIds = new Set(snapshots.sources.map(source => source.id));
  const packs = {};
  await mkdir(join(destination, "packs"), {recursive: true});
  async function pack(id, data, dependencies, bounds = []) {
    const bytes = encode(data);
    const sha256 = digest(bytes);
    const url = `packs/${sha256}.json`;
    await writeFile(join(destination, url), bytes);
    packs[id] = {url, bytes: bytes.length, sha256, dependencies, ...(bounds.length ? {bounds} : {})};
  }
  await pack("sorting", await sortingData(release, guide), []);
  await pack("boundaries", await read(join(release, "location-boundaries.json")), ["sorting"]);
  await pack("reference", {
    tags: guide.tags, source_records: guide.source_records, cleaning_teams: guide.cleaning_teams,
    bulky_areas: guide.bulky_areas, bulky_item_types: guide.bulky_item_types,
  }, ["sorting"]);
  for (const area of guide.areas) {
    const id = area.id;
    if (!slug.test(id)) throw Error("Invalid municipality ID");
    const snapshots = {};
    const keys = ["schedule", "facilities", "bins", "clothing_bins"];
    for (const kind of keys) {
      const source = area[kind + "_source"];
      if (!source) continue;
      if (!slug.test(source) || !sourceIds.has(source)) throw Error(`Unknown snapshot ${source}`);
      snapshots[kind] = await read(join(snapshotDirectory, source + ".json"));
      const shapes = snapshots[kind].street_shapes ?? [];
      for (const shape of shapes) {
        const asset = shape.asset;
        if (!/^street-shape-[a-f0-9]{64}$/.test(asset)) throw Error("Invalid street shape");
        await pack(asset, await read(join(snapshotDirectory, asset + ".json")), [`region-${id}`]);
      }
    }
    const bounds = [area.schedule_source, area.facilities_source].flatMap(source => guide.nearby_bounds[source] ?? []);
    await pack(`region-${id}`, {
      id,
      calendar: guide.calendars[id],
      daily_routes: guide.daily_routes[id],
      bulky: guide.bulky_areas.includes(id) ? await read(join(release, "data/bulky", id + ".json")) : null,
      fleet: guide.live[area.live_source] ?? null,
      live_review: {
        route_relay: area.route_relay, assigned_trips: area.assigned_trips, chiayi_trip: area.chiayi_trip,
        chiayi_street_trip: area.chiayi_street_trip, city_estimate_scopes: area.city_estimate_scopes,
        estimates: guide.live[area.arrivals_source],
        arrival_routes: area.arrival_routes, arrival_streams: area.arrival_streams,
        arrival_models: id === "kaohsiung" ? await read(join(release, "arrival-models.json")) : undefined,
      },
      snapshots,
    }, ["sorting"], bounds);
  }
  const schema = {major: 1, minor: 0};
  const body = {schema, source_revision: guide.revision, reader_capabilities: ["sorting-v1", "regions-v1"], packs};
  const id = digest(encode(body));
  const manifest = {...body, id};
  await mkdir(join(destination, id), {recursive: true});
  await writeFile(join(destination, id, "manifest.json"), encode(manifest));
  const pointer = {schema: EDITION_POINTER_SCHEMA, editions: [{id, url: `${id}/manifest.json`}]};
  const temporary = join(destination, "current.pending");
  await writeFile(temporary, encode(pointer));
  await rename(temporary, join(destination, "current.json"));
  return manifest;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const manifest = await buildEditions(process.argv[2] ?? "dist");
  console.log(`Edition ${manifest.id} (${manifest.source_revision})`);
  for (const [id, pack] of Object.entries(manifest.packs)) console.log(`${id} ${pack.bytes} bytes`);
}
