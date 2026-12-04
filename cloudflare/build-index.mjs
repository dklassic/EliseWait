import {readFile, mkdir, writeFile, rm} from "node:fs/promises";
import {bucket} from "./bucket.mjs";

const read = async path => JSON.parse(await readFile(path, "utf8"));
const guide = await read("dist/data/guide.json");
const root = "dist/reminder-data";
await rm(root, {recursive: true, force: true});
await mkdir(root);
for (const area of guide.areas) {
  const dir = root + "/" + area.id;
  await mkdir(dir);
  const context = {calendars: {[area.id]: guide.calendars[area.id]},
    daily_routes: {[area.id]: {reported_streams: guide.daily_routes?.[area.id]?.reported_streams}}};
  await writeFile(dir + "/calendar.json", JSON.stringify(context));
  for (const [kind, source] of [["stop", area.schedule_source], ["facility", area.facilities_source]]) {
    if (!source) continue;
    const shards = new Map();
    for (const row of (await read("dist/data/snapshots/" + source + ".json")).records) {
      if (kind === "stop" && row.time_basis === "superseded") continue;
      if (kind === "facility" && row.kind !== "timed_facility") continue;
      const key = bucket(row.id);
      if (!shards.has(key)) shards.set(key, []);
      shards.get(key).push(row);
    }
    for (const [key, rows] of shards)
      await writeFile(dir + "/" + kind + "-" + key + ".json", JSON.stringify(rows));
  }
}
