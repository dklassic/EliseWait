// Offline audit of a dated collection service using full, preserved city responses.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {basename} from "node:path";
import {gunzipSync} from "node:zlib";
import {pathToFileURL} from "node:url";
import {weekday} from "../crates/trash-web/static/common.js";
import {freshObservation, observations} from "../crates/trash-web/static/gps.js";
import {exclusiveCityWindow, indexGushanEstimates, namesStop, reportedGushanVisit, soleCityAssignmentDuring} from "../crates/trash-web/static/gushan-live.js";
import {distance} from "../crates/trash-web/static/stop-schedules.js";
import {loadArchive} from "./review-kaohsiung-service.mjs";

const clock = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const key = r => JSON.stringify([r.village, r.addr, r.time, r.end_time]);
const local = t => new Date(t + 28800000).toISOString().replace("Z", "+08:00");
const inside = (at, start, end) => at >= clock(start) && at < clock(end) + 1;
const fileEvidence = c => ({file:c.file, sha256:c.sha256, count:c.payload.data.length, received:local(c.received)});

export function reviewCityEstimates(stops, baseline, archive, date, through) {
  const midnight = Date.parse(date + "T00:00:00+08:00");
  const at = when => (when - midnight) / 60000;
  const reads = archive.filter(r => (r.received ?? r.started) <= through &&
    local(r.started).startsWith(date)).sort((a,b) => (a.received ?? a.started) - (b.received ?? b.started));
  const dated = reads.filter(r => r.source === "estimates" && !r.error);
  const cities = [baseline, ...dated].map(r => ({...r, index:indexGushanEstimates(r.payload)}));
  const scopes = [];
  const activeCityAt = when => {
    const read = reads.findLast(r => r.source === "estimates" && (r.received ?? r.started) <= when);
    return read && !read.error && when - read.started < 600000 && cities.find(c => c.file === read.file);
  };
  if (!dated.length || cities.at(-1).received - baseline.received < 600000) return {scopes};
  const weekdayNumber = weekday(date);
  const byCityRun = Map.groupBy(stops, r => JSON.stringify([r.district, r.responsibility, r.run]));
  const fleets = reads.filter(r => r.source === "observations" && !r.error).map(r => {
    const rawPlates = Map.groupBy(r.payload.data.filter(x => typeof x.car === "string"), x => x.car.trim());
    const fixes = observations(r.payload, "kaohsiung_positions").filter(f =>
      rawPlates.get(f.id)?.length === 1 && f.when <= r.received && freshObservation(f, 60, r.received));
    const city = activeCityAt(r.received);
    return {...r, fixes:new Map(fixes.map(f => [f.id, f])), city};
  }).filter(r => r.city);
  for (const [route, rows] of Map.groupBy(stops, r => r.route_id)) {
    const {district,responsibility,run} = rows[0];
    const sourceRows = byCityRun.get(JSON.stringify([district,responsibility,run]));
    const duplicates = Map.groupBy(sourceRows,key);
    // The browser uses the same stale-weekday check for an undated municipal file.
    if (cities.some(c => rows.some(r => !r.days?.recycling?.includes(weekdayNumber) &&
        reportedGushanVisit(r,"recycling",c.index) !== undefined))) continue;
    for (const stream of ["garbage","recycling"]) {
      const service = rows.filter(r => r.days?.[stream]?.includes(weekdayNumber));
      const validated = service.filter(r => {
        if (!r.addr || !r.village || !r.time || !r.end_time || duplicates.get(key(r)).length !== 1 ||
            r.visit_kind === "segment" || /沿線|沿路收|→|[～~]|[一二三四五六七八九十百千0-9]至[一二三四五六七八九十百千0-9]/.test(r.addr)) return false;
        const plate = reportedGushanVisit(r, stream, cities[0].index)?.plate;
        return !!plate && cities.every(c => exclusiveCityWindow(r, stream, c.index, plate));
      });
      for (const [plate, visits] of Map.groupBy(validated, r => reportedGushanVisit(r,stream,cities[0].index).plate)) {
        // A download must land during this plate's full city-published run. The selected
        // visits may be only a few points in a longer run with an incomplete weekday register.
        const serviceFiles = cities.slice(1).filter(c => {
          const minute = at(c.received);
          return soleCityAssignmentDuring(visits[0], stream, c.index, plate, minute, minute);
        }).map(c => c.file);
        if (!serviceFiles.length) continue;
        const anchors = new Map();
        for (const fleet of fleets) {
          const fix = fleet.fixes.get(plate);
          if (!fix || anchors.has(fix.when) || !local(fix.when).startsWith(date)) continue;
          // A newer city download arriving between GPS observation and receipt cannot
          // corroborate what the city published at the time of that observation.
          const capture = activeCityAt(fix.when);
          const minute = at(fix.when);
          if (!capture || !soleCityAssignmentDuring(visits[0], stream, capture.index, plate, minute, minute) ||
              !soleCityAssignmentDuring(visits[0], stream, fleet.city.index, plate, minute, minute)) continue;
          const city = capture.index;
          const nearby = sourceRows.filter(r => {
            if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon) || distance(r.lat,r.lon,fix.lat,fix.lon) > 45) return false;
            const e = reportedGushanVisit(r,stream,city);
            if (!r.days?.[stream]?.includes(weekdayNumber) && e?.plate !== plate) return false;
            return !r.time || !r.end_time || inside(minute,r.time,r.end_time) || (e?.validEstimate && inside(minute,e.start,e.end));
          });
          if (nearby.length !== 1 || !visits.includes(nearby[0]) || !inside(minute, nearby[0].time, nearby[0].end_time)) continue;
          const stop = nearby[0];
          // District rows can share one point even when the next stop’s printed clock differs from the city file.
          // A device explicitly naming that other stop cannot corroborate this one.
          if (!namesStop(fix, stop) && sourceRows.some(r => r.addr !== stop.addr && namesStop(fix, r))) continue;
          const estimate = reportedGushanVisit(stop,stream,city);
          anchors.set(fix.when, {stop:stop.id, address:stop.addr, window:[stop.time,stop.end_time],
            city_window:[estimate.start,estimate.end], device_time:local(fix.when), receipt:local(fleet.received),
            lat:fix.lat, lon:fix.lon, city_file:capture.file,
            distance_m:Math.round(distance(stop.lat,stop.lon,fix.lat,fix.lon)*10)/10, file:fleet.file, sha256:fleet.sha256});
        }
        if (anchors.size) scopes.push({route,source_route:[district,responsibility,run].join("-"),stream,plate,weekday:weekdayNumber,
          visits:visits.sort((a,b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id)).map(v => v.id),
          city_windows: Object.fromEntries(visits.map(v => [v.id, cities.map(c => {
            const e = reportedGushanVisit(v,stream,c.index);
            return [e.start,e.end];
          })])),
          service_files:serviceFiles, anchors:[...anchors.values()]});
      }
    }
  }
  return {date, through:local(through), city_files:cities.map(fileEvidence), fleet_files:fleets.length,
    scopes:scopes.sort((a,b) => a.route.localeCompare(b.route,"zh-Hant") || a.stream.localeCompare(b.stream))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [baselineFile, baselineReceipt, archiveDir, cutoff] = process.argv.slice(2);
  if (!cutoff) throw Error("Usage: node scripts/review-kaohsiung-city-estimates.mjs BASELINE_JSON RECEIPT_ISO ARCHIVE CUTOFF_ISO");
  const input = await readFile(baselineFile);
  const bytes = baselineFile.endsWith(".gz") ? gunzipSync(input) : input;
  const baseline = {file:basename(baselineFile), sha256:createHash("sha256").update(bytes).digest("hex"),
    received:Date.parse(baselineReceipt),payload:JSON.parse(bytes)};
  const stops = JSON.parse(await readFile(new URL("../data/snapshots/kaohsiung-gushan-stop-schedule.json",import.meta.url))).records;
  console.log(JSON.stringify(reviewCityEstimates(stops, baseline, await loadArchive(archiveDir),
    local(baseline.received).slice(0,10), Date.parse(cutoff)), null, 2));
}
