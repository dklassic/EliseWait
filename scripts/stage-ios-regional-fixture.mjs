import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

const [device, app, editions, phase] = process.argv.slice(2);
if (!device || !app || !editions || ![undefined, "--retired", "--route-fallback"].includes(phase)) {
  throw Error("Usage: node scripts/stage-ios-regional-fixture.mjs SIMULATOR APP EDITIONS [--retired|--route-fallback]");
}

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const readJSON = async path => JSON.parse(await readFile(path));
const pointer = await readJSON(join(editions, "current.json"));
const current = await readJSON(join(editions, pointer.editions[0].url));
const sorting = current.packs.sorting;
if (!/^[a-f0-9]{64}$/.test(sorting.sha256) || sorting.url !== `packs/${sorting.sha256}.json`) {
  throw Error("Fixture sorting pack has an invalid path");
}
const sortingBytes = await readFile(join(editions, sorting.url));
if (sortingBytes.length !== sorting.bytes || digest(sortingBytes) !== sorting.sha256) {
  throw Error("Fixture sorting pack failed verification");
}
const taipeiPack = current.packs["region-taipei"];
const taipeiBytes = await readFile(join(editions, taipeiPack.url));
if (taipeiBytes.length !== taipeiPack.bytes || digest(taipeiBytes) !== taipeiPack.sha256) {
  throw Error("Taipei fixture pack failed verification");
}
const taipeiBulky = JSON.parse(taipeiBytes).bulky;

const everyDay = [1, 2, 3, 4, 5, 6, 7];
const geometry = Buffer.from(JSON.stringify({geometry: {
  type: "MultiLineString", coordinates: [[[121.564472, 25.033964], [121.568, 25.034]]],
}}));
const geometryHash = digest(geometry);
const geometryId = "street-shape-" + geometryHash;
const placeSnapshot = (kind, records) => ({
  catalog: `https://example.invalid/${kind}`,
  publisher: "Regional journey fixture",
  retrieved_at: "2026-12-04T17:00:00+08:00",
  records,
});
const region = (id, records, bounds = [], bulky, otherPlaces = {}, calendar) => {
  const bytes = Buffer.from(JSON.stringify({
    id,
    bulky,
    calendar,
    snapshots: {schedule: {
      ...placeSnapshot("timetable", records),
      ...(id === "taipei" && {street_shapes: [{
        asset: geometryId, route: "fixture-route", stream: "garbage", run: "", weekdays: everyDay,
        valid_from: "2026-01-01", valid_through: "2099-12-31", source_url: "https://example.invalid/official-route",
        license_url: "https://example.invalid/license", attribution: "Official fixture geometry",
      }]}),
    }, ...otherPlaces},
  }));
  const sha256 = digest(bytes);
  return {id: "region-" + id, bytes, descriptor: {
    url: "packs/" + sha256 + ".json", bytes: bytes.length, sha256, dependencies: ["sorting"], bounds,
  }};
};
const regions = [
  region("taipei", [
    {id: "journey-address", addr: "Fixture Lane 81", time: "19:30", route: "Fixture route",
      route_id: "fixture-route", service_days: everyDay},
    {id: "journey-neighbor", addr: "Fixture Lane 90", time: "20:00", route: "Fixture route",
      route_id: "fixture-route", service_days: everyDay},
    {id: "journey-near-home", addr: "Taipei home fixture", time: "23:59", lat: 25.033964, lon: 121.564472,
      service_days: everyDay},
    {id: "journey-house-reference", addr: "Fixture Lane 95 opposite", time: "20:30", service_days: everyDay,
      district: "信義區", lat: 25.021, lon: 121.575, point_basis: "house_number",
      point_source_url: "https://example.invalid/address-source",
      house_reference: {address: "Fixture Lane 95", pickup_side: "opposite"}},
  ].filter(row => phase !== "--retired" || row.id !== "journey-address"),
  [[25.033964, 121.564472, 25.033964, 121.564472]], taipeiBulky, {
    facilities: placeSnapshot("facilities", [
      {id: "fixture-facility", kind: "timed_facility", addr: "Drop-off Fixture Lane", phone: "02-1234-5678", operator: "Fixture depot",
        note: "Fixture hours 06:00–23:00"},
      {id: "fixture-address-only-facility", kind: "timed_facility", addr: "Address-only Drop-off Lane",
        operator: "Fixture all-day depot", note: "Fixture hours 00:00–24:00"},
    ]),
    bins: placeSnapshot("bins", [
      {id: "fixture-bin", kind: "city_bin", addr: "Public Bin Fixture Lane", operator: "Fixture cleanup team"},
      ...Array.from({length: 19}, (_, index) => ({
        id: `fixture-extra-bin-${index}`, kind: "city_bin", addr: `More Bin Fixture Lane ${index}`,
      })),
      {id: "fixture-venue-bin", kind: "venue_bin", addr: "Venue Bin Fixture Lane", operator: "Fixture venue"},
    ]),
    clothing_bins: placeSnapshot("clothing", [
      {id: "fixture-clothing", addr: "Clothing Fixture Lane", permit: "FIX-8", operator: "Fixture recycler"},
    ]),
  }, {
    facility_hours: {
      source_url: "https://example.invalid/facilities/hours",
      effective_from: "2026-01-01",
      rule: [{
        operators: ["Fixturedepot"],
        note: "Fixture hours 06:00–23:00",
        streams: ["garbage"],
        period: [{days: everyDay, windows: ["06:00–12:00", "18:00–23:00"]}],
      }, {
        operators: ["Fixtureall-daydepot"],
        note: "Fixture hours 00:00–24:00",
        streams: ["garbage"],
        period: [{days: everyDay, windows: ["00:00–24:00"]}],
      }],
    },
  }),
  region("new-taipei", [
    {id: "journey-local-stop", addr: "New Taipei address fixture", time: "23:59", service_days: everyDay},
  ]),
];
const manifest = {
  schema: {major: 1, minor: 0},
  source_revision: "ios-regional-journey",
  reader_capabilities: ["sorting-v1", "regions-v1"],
  packs: {
    sorting,
    ...Object.fromEntries(regions.map(({id, descriptor}) => [id, descriptor])),
    [geometryId]: {url: `packs/${geometryHash}.json`, bytes: geometry.length, sha256: geometryHash, dependencies: ["region-taipei"]},
  },
};

execFileSync("xcrun", ["simctl", "install", device, app]);
const container = execFileSync("xcrun", ["simctl", "get_app_container", device, "tw.elisewait.app", "data"],
  {encoding: "utf8"}).trim();
const store = join(container, "Library", "Application Support", "Editions");
const active = join(store, "active.json");
const installed = await readJSON(active).catch(error => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
if (installed && installed.source_revision !== manifest.source_revision) {
  throw Error("Use a test simulator with no active edition");
}
await mkdir(join(store, "packs"), {recursive: true});
await writeFile(join(store, "packs", sorting.sha256), sortingBytes);
for (const {bytes, descriptor} of regions) await writeFile(join(store, "packs", descriptor.sha256), bytes);
await writeFile(join(store, "packs", geometryHash), geometry);
const writeManifest = (path, body) => writeFile(path, JSON.stringify({...body, id: digest(JSON.stringify(body))}));
if (phase === "--route-fallback") {
  await writeManifest(join(store, "region-taipei.json"), manifest);
  await writeManifest(active, {...manifest, packs: {sorting}});
} else {
  await writeManifest(active, manifest);
}
