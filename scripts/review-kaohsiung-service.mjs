// Replay saved full municipal responses. This script makes no network requests.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {gunzipSync} from "node:zlib";
import {freshObservation, observations} from "../crates/trash-web/static/gps.js";
import {gushanObservationHistory, gushanView, indexGushanEstimates, inGushanPreviewPeriod,
  reportedGushanVisit} from "../crates/trash-web/static/gushan-live.js";
import {distance} from "../crates/trash-web/static/stop-schedules.js";

const route = "鼓山區-三-1";
const streams = ["garbage", "recycling"];
const gps = {min_interval_seconds: 60}, arrivals = {min_interval_seconds: 600};
const hash = value => createHash("sha256").update(value).digest("hex");
const local = ms => new Date(ms + 8 * 3600000).toISOString().replace("Z", "+08:00");
const day = ms => local(ms).slice(0, 10);

export async function loadArchive(dir) {
  const manifest = await readFile(resolve(dir, "observations.ndjson"), "utf8");
  const captures = [];
  for (const line of manifest.split(/\n/).filter(line => line.trim())) {
    const row = JSON.parse(line);
    const started = Math.round(row.issued * 1000);
    if (!["estimates", "observations"].includes(row.source) || !Number.isFinite(row.issued) || !Number.isSafeInteger(started))
      throw Error("Missing source or request start in archive");
    if (row.error) {
      captures.push({source: row.source, started, error: row.error});
      continue;
    }
    const received = Math.round(row.retrieved * 1000);
    if (!Number.isFinite(row.retrieved) || !Number.isSafeInteger(received) || started > received) throw Error("Invalid receipt time for " + row.file);
    const data = await readFile(resolve(dir, row.file));
    const raw = row.file.endsWith(".gz") ? gunzipSync(data) : data;
    if (!row.sha256 || hash(raw) !== row.sha256) throw Error("Digest mismatch for " + row.file);
    const payload = JSON.parse(raw);
    if (!Array.isArray(payload.data) || payload.data.length !== row.count) throw Error("Record count mismatch for " + row.file);
    captures.push({source: row.source, started, received, payload, sha256: row.sha256,
      file: row.file, server_date: row.server_date ?? null, last_modified: row.last_modified ?? null});
  }
  return captures;
}

function cityPublication(read, city, stops, previous) {
  const byStream = Object.fromEntries(streams.map(stream => [stream, stops.map(stop => {
    const match = reportedGushanVisit(stop, stream, city);
    if (match === null) return {sequence: stop.sequence, ambiguous: true};
    if (!match) return {sequence: stop.sequence, missing: true};
    return {sequence: stop.sequence, plate: match.plate,
      city_window: match.validEstimate ? [match.start, match.end] : null};
  })]));
  const semantic = hash(JSON.stringify(byStream));
  return {received: local(read.received), request_started: local(read.started),
    file: read.file, citywide_rows: read.payload.data.length, sha256: read.sha256,
    server_date: read.server_date, last_modified: read.last_modified,
    row_fields: [...new Set(read.payload.data.flatMap(row => Object.keys(row || {})))].sort(),
    matched_visits: byStream, matched_visits_sha256: semantic,
    compared_to: previous?.received ?? null,
    receipt_date_changed: previous ? previous.received.slice(0, 10) !== day(read.received) : null,
    citywide_bytes_changed: previous ? previous.sha256 !== read.sha256 : null,
    matched_visits_changed: previous ? previous.matched_visits_sha256 !== semantic : null};
}

function describeFix(fix, stops, now) {
  const byDistance = stops.map(stop => ({sequence: stop.sequence,
    meters: distance(fix.lat, fix.lon, stop.lat, stop.lon)})).sort((a, b) => a.meters - b.meters);
  const near = byDistance[0];
  return {plate: fix.id, device_time: local(fix.when), route: fix.route, address: fix.address, lat: fix.lat, lon: fix.lon,
    fresh_at_receipt: fix.when <= now && freshObservation(fix, gps.min_interval_seconds, now),
    nearest_sequence: near.sequence, nearest_meters: Math.round(near.meters),
    stops_within_45m: byDistance.filter(stop => stop.meters <= 45)
      .map(stop => ({sequence: stop.sequence, meters: Math.round(stop.meters)}))};
}

function reviewStream(tracked, city, fleet, now, finished, previouslyAssigned) {
  const windows = [], pins = new Map(), progress = new Map(), predictions = [];
  const lastAssigned = new Set(), allStops = tracked[0].selection.routeStops;
  for (const item of tracked) {
    const selection = item.selection;
    const plate = reportedGushanVisit(selection.stop, selection.stream, city.rows)?.plate;
    if (plate) {
      lastAssigned.add(plate);
      if (day(now) === selection.date && city.status === "ok") previouslyAssigned.add(plate);
    }
    let trail = [];
    if (inGushanPreviewPeriod(selection, now)) trail = item.observe(selection, city, fleet, now);
    else item.observe = gushanObservationHistory();
    if (!finished) continue;
    const view = gushanView(selection, city, fleet, trail, now);
    const seq = selection.stop.sequence;
    if (view.estimate) windows.push(seq);
    if (view.vehicle) pins.set(view.vehicle.id, {...describeFix(view.vehicle, allStops, now),
      basis: view.previousStop ? "street_after_observed_stop" : "unique_stop",
      ...(view.previousStop ? {previous_stop: view.previousStop} : {})});
    if (view.progress) {
      const confirmed = view.progress.sequence;
      if (!progress.has(confirmed)) progress.set(confirmed, []);
      progress.get(confirmed).push({selected_sequence: seq, remaining: view.progress.remaining, passed: view.progress.passed});
    }
    if (view.prediction) predictions.push(seq);
  }
  if (!finished) return;
  const fleetRows = fleet.status === "ok" ? fleet.rows : [];
  const published = fleetRows.filter(fix => lastAssigned.has(fix.id));
  const withdrawn = fleetRows.filter(fix => previouslyAssigned.has(fix.id) && !lastAssigned.has(fix.id));
  return {last_city_assignments: [...lastAssigned].sort(),
    matching_fleet_fixes: published.map(fix => describeFix(fix, allStops, now)),
    previously_assigned_fleet_fixes: withdrawn.map(fix => describeFix(fix, allStops, now)),
    displayed_city_window_sequences: windows, displayed_truck_pins: [...pins.values()],
    confirmed_progress: [...progress].map(([sequence, targets]) => ({sequence, targets})),
    app_prediction_sequences: predictions};
}

function summarize(receipts, stream) {
  const fleet = receipts.filter(row => row.source === "observations" && !row.error);
  const pins = new Map(), advances = new Map(), windows = new Set();
  const deviceTimes = new Set();
  for (const row of fleet) {
    const seen = row[stream];
    for (const fix of [...seen.matching_fleet_fixes, ...seen.previously_assigned_fleet_fixes])
      deviceTimes.add(fix.plate + "/" + fix.device_time);
  }
  for (const row of receipts) {
    const result = row[stream];
    for (const sequence of result.displayed_city_window_sequences) windows.add(sequence);
    for (const pin of result.displayed_truck_pins) {
      const id = pin.plate + "/" + pin.device_time;
      if (!pins.has(id)) pins.set(id, {...pin, first_shown: row.time});
      for (const progress of result.confirmed_progress.filter(item => item.sequence === pin.nearest_sequence)) {
        // Later fixes at the same visit can retain its count without establishing another advance.
        const advance = pin.plate + "/" + progress.sequence;
        if (!advances.has(advance)) advances.set(advance, {plate: pin.plate, device_time: pin.device_time,
          first_shown: row.time, ...progress});
      }
    }
  }
  const uniquePins = [...pins.values()];
  const anchored = uniquePins.filter(fix => fix.basis === "unique_stop");
  return {fleet_receipts: fleet.length,
    fleet_receipts_with_last_city_assigned_plate: fleet.filter(row => row[stream].matching_fleet_fixes.length).length,
    fleet_receipts_with_withdrawn_plate: fleet.filter(row => row[stream].previously_assigned_fleet_fixes.length).length,
    distinct_device_fixes_seen: deviceTimes.size, distinct_displayed_device_fixes: uniquePins.length,
    distinct_fixes_at_unique_stops: anchored.length, distinct_fixes_on_street_after_an_observed_stop: uniquePins.length - anchored.length,
    unique_stop_sequences: [...new Set(anchored.map(fix => fix.nearest_sequence))].sort((a, b) => a - b),
    sequences_with_displayed_city_window: [...windows].sort((a, b) => a - b),
    unique_displayed_fixes: uniquePins, confirmed_progress: [...advances.values()]};
}

export function reviewService(stops, reads, date) {
  const midnight = Date.parse(date + "T00:00:00+08:00");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(midnight) || day(midnight) !== date)
    throw Error("Supply the service date as YYYY-MM-DD");
  const routeStops = stops.filter(stop => stop.route_id === route).sort((a, b) => a.sequence - b.sequence);
  if (!routeStops.length) throw Error("Missing reviewed Gushan stops");
  const tracked = streams.map(stream => routeStops.map(stop => ({
    selection: {date, stop, stream, routeStops, gps, arrivals, allowedRoutes: [route], allowedStreams: streams},
    observe: gushanObservationHistory(),
  })));
  const events = reads.flatMap(read => {
    // The collector records only a failed request's start. Invalidate its old
    // state immediately and do not claim an observed callback or elapsed time.
    const first = {time: read.started, kind: read.error ? "error" : "start", read};
    return read.error ? [first] : [first, {time: read.received, kind: "receipt", read}];
  }).sort((a, b) => a.time - b.time);
  const state = {estimates: {}, observations: {}};
  const previouslyAssigned = streams.map(() => new Set());
  const city_publications = [], receipts = [];
  for (const {time, kind, read} of events) {
    const {source} = read;
    if (kind === "start") state[source] = {...state[source], status: "loading"};
    if (kind === "error") state[source] = {...state[source], status: "failed"};
    if (kind === "receipt") {
      const rows = source === "estimates" ? indexGushanEstimates(read.payload, [route]) :
        observations(read.payload, "kaohsiung_positions");
      // Chrome cannot read the municipal Date/Age cross-origin. The archived HTTP
      // headers are reported in publications and kept separate from browser state.
      state[source] = {status: "ok", rows, started: read.started, received: time};
      if (source === "estimates") city_publications.push(cityPublication(read, rows, routeStops, city_publications.at(-1)));
    }
    const finished = kind !== "start";
    const result = Object.fromEntries(streams.map((stream, i) => [stream,
      reviewStream(tracked[i], state.estimates, state.observations, time, finished, previouslyAssigned[i])]));
    if (finished) receipts.push({source, time: local(time), request_started: local(read.started),
      file: read.file, sha256: read.sha256, raw_count: read.payload?.data.length,
      server_date: read.server_date, last_modified: read.last_modified,
      last_city_receipt: state.estimates.received ? local(state.estimates.received) : null,
      last_fleet_receipt: state.observations.received ? local(state.observations.received) : null,
      error: read.error, ...result});
  }
  return {date, timezone: "Asia/Taipei", route,
    stops: routeStops.map(({id, sequence, addr, time, end_time, days}) => ({id, sequence, addr, time, end_time, days})),
    streams: Object.fromEntries(streams.map(stream => [stream, summarize(receipts, stream)])),
    city_publications, receipts};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [dir, date, schedule] = process.argv.slice(2);
  if (!dir || !date) throw Error("Usage: node scripts/review-kaohsiung-service.mjs ARCHIVE YYYY-MM-DD [SCHEDULE]");
  const schedulePath = schedule || new URL("../data/snapshots/kaohsiung-gushan-stop-schedule.json", import.meta.url);
  const register = await readFile(schedulePath);
  const result = reviewService(JSON.parse(register).records, await loadArchive(dir), date);
  console.log(JSON.stringify({register_sha256: hash(register), ...result}, null, 2));
}
