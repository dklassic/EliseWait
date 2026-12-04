// Offline editorial review of dated municipal fleet files against the shipped timetable.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {inspectNtpcFleet} from "../cloudflare/new-taipei.mjs";
import {
  newTaipeiAnchor, newTaipeiObservation, newTaipeiOrderedRun, newTaipeiProgress,
} from "../crates/trash-web/static/new-taipei-live.js";

const minute = 60_000;
const dayOf = time => new Date(time + 480 * minute).toISOString().slice(0, 10);

function parseRead(sample) {
  const now = Date.parse(sample.retrieved_at);
  if (!Number.isFinite(now) || !/(?:Z|[+-]\d\d:\d\d)$/.test(sample.retrieved_at))
    throw Error("Supply the municipal file’s receipt timestamp with its timezone");
  const {routes: fleet, conflicts, assignments, exactDuplicates} = inspectNtpcFleet(sample.text, now);
  return {fleet, conflicts, assignments, exactDuplicates, now, retrieved: sample.retrieved_at};
}

function reviewRoute(id, stops, reads, date, changedAssignments) {
  const reasons = new Set(), plates = new Set(), anchors = [], advances = [], seen = [];
  if (!newTaipeiOrderedRun(stops)) reasons.add("unverified stop order or service day");
  if (changedAssignments.has(id)) reasons.add("plate reported on another route");
  const latestByPlate = new Map();
  let previous, mostRecent;
  for (const [i, read] of reads.entries()) {
    if (read.conflicts.has(id)) reasons.add("conflicting observations at the same timestamp");
    const vehicles = (read.fleet.get(id) || []).filter(fix => read.now - fix.when <= 10 * minute);
    for (const fix of vehicles) {
      plates.add(fix.plate);
      const prior = latestByPlate.get(fix.plate);
      if (prior && (fix.when < prior.when || (fix.when === prior.when && (fix.lat !== prior.lat || fix.lon !== prior.lon))))
        reasons.add("out-of-order or changed observation across reads");
      latestByPlate.set(fix.plate, fix);
    }
    if (vehicles.length > 1) reasons.add("multiple vehicles");
    let anchor;
    if (vehicles.length === 1 && stops.length) {
      const fix = newTaipeiObservation({retrieved_at: read.retrieved, vehicles}, date, stops, read.now);
      if (fix) {
        anchor = newTaipeiAnchor(fix, date, stops, read.now);
        seen.push(anchor ? "anchored" : "no unique anchor");
      } else {
        reasons.add("fresh fix outside active route or timetable");
        seen.push("outside active visit");
      }
    } else {
      seen.push(vehicles.length ? "ambiguous or missing schedule" : "absent or stale");
    }
    if (anchor) {
      if (mostRecent && (mostRecent.fix.when > anchor.fix.when || mostRecent.stop.sequence > anchor.stop.sequence))
        reasons.add("reversed scheduled order or observation time");
      if (newTaipeiProgress(previous, anchor, stops.at(-1), stops)) advances.push([i, i + 1]);
      anchors.push({read: i + 1, sequence: anchor.stop.sequence, stop: anchor.stop.id,
        observed_at: new Date(anchor.fix.when).toISOString(), scheduled: anchor.stop.time, distance_m: Math.round(anchor.meters)});
      mostRecent = anchor;
    }
    previous = anchor;
  }
  if (plates.size > 1) reasons.add("plate changed or multiple vehicles");
  if (!advances.length) reasons.add("no consecutive qualifying advance");
  const next = mostRecent && stops.find(row => row.sequence > mostRecent.stop.sequence);
  return {id, district: stops[0]?.district, qualified: reasons.size === 0, reasons: [...reasons], seen, anchors, advances,
    next: next && {id: next.id, sequence: next.sequence, time: next.time}, vehicles: plates.size};
}

export function reviewRoutes(stops, samples) {
  if (samples.length < 2) throw Error("At least two reads are required");
  const reads = samples.map(parseRead);
  const date = dayOf(reads[0].now);
  if (reads.some((read, i) => dayOf(read.now) !== date || (i && read.now - reads[i - 1].now < 5 * minute)))
    throw Error("Reads need independent five-minute intervals on the same service date");
  const day = new Date(date + "T00:00:00Z").getUTCDay() || 7;
  const byRoute = new Map();
  for (const row of stops) {
    if (!row.days?.garbage?.includes(day)) continue;
    const rows = byRoute.get(row.route_id) || [];
    rows.push(row);
    byRoute.set(row.route_id, rows);
  }
  const assignments = new Map();
  for (const read of reads) {
    for (const [plate, routes] of read.assignments) {
      const lines = assignments.get(plate) || new Set();
      for (const line of routes) lines.add(line);
      assignments.set(plate, lines);
    }
  }
  const switches = [...assignments.values()].filter(routes => routes.size > 1);
  const changedAssignments = new Set(switches.flatMap(routes => [...routes]));
  const ids = new Set(reads.flatMap(read => [...read.fleet.keys(), ...read.conflicts, ...changedAssignments]));
  const routes = [...ids].sort().map(id => {
    const ordered = (byRoute.get(id) || []).sort((a, b) => a.sequence - b.sequence);
    return reviewRoute(id, ordered, reads, date, changedAssignments);
  });
  return {date, changed_assignments: switches.length, routes,
    reads: reads.map(read => ({retrieved_at: read.retrieved, routes: read.fleet.size, exact_duplicates: read.exactDuplicates,
      conflicting_routes: read.conflicts.size}))};
}

async function main() {
  const [snapshot, manifest] = process.argv.slice(2);
  if (!snapshot || !manifest) throw Error("Usage: node scripts/review-new-taipei-routes.mjs SNAPSHOT.json READS.json");
  const schedule = JSON.parse(await readFile(snapshot, "utf8"));
  if (schedule.source_id !== "new-taipei-stop-schedule") throw Error("Expected the New Taipei municipal schedule");
  const files = JSON.parse(await readFile(manifest, "utf8"));
  const samples = [];
  for (const ref of files) {
    const bytes = await readFile(resolve(dirname(manifest), ref.csv));
    if (createHash("sha256").update(bytes).digest("hex") !== ref.sha256) throw Error("Changed source file: " + ref.csv);
    samples.push({...ref, text: bytes.toString("utf8")});
  }
  console.log(JSON.stringify(reviewRoutes(schedule.records, samples), null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
