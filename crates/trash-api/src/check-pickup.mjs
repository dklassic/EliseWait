// Executed from the deployed web bundle so dispatch and the homepage use the
// same published timetable, calendar exceptions and overnight service rules.
import {readFile} from "node:fs/promises";
// Keep this import compatible with an earlier static release during rollout.
import {nearbyVisits} from "./home-nearby.js";

const [areaId, kind, stop, seconds] = process.argv.slice(1);
const guide = JSON.parse(await readFile("data/guide.json", "utf8"));
const area = guide.areas.find(a => a.id === areaId);
const source = kind === "stop" ? area?.schedule_source : area?.facilities_source;
const pickup = Number(seconds);
let spot = null;
if (source && Number.isSafeInteger(pickup) && pickup % 60 === 0) {
  const snapshot = JSON.parse(await readFile("data/snapshots/" + source + ".json", "utf8"));
  const row = snapshot.records.find(r => r.id === stop);
  if (row) {
    const local = new Date((pickup + 8 * 3600) * 1000).toISOString();
    const feed = {area, kind, snapshot: {records: [row]}};
    const {visits} = nearbyVisits(guide, [feed], local.slice(0, 10), null, 0, {homeAreaId: areaId});
    if (visits.some(visit => visit.time === local.slice(11, 16))) {
      spot = row.addr || row.operator || row.route || row.id;
    }
  }
}
process.stdout.write(JSON.stringify(spot));
