// Evaluate one operator/run/stream on complete service dates. No network or publishing.
import {readFile, writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {at, minute, projectedRange, routeSignature, timetableProjection} from "../crates/trash-web/static/arrival-estimator.js";

const dayMs = 86400000;
const bands = ["5–10", "10–15"];
const quantile = (values, p) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] : null;
const ratio = (a, b) => b ? a / b : null;
const verifiedOrigins = new Set(["operator_stop_event", "field_observation"]);
function localDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day + "T00:00:00Z").toISOString().slice(0, 10) !== day)
    throw Error("Invalid service date " + day);
  return day;
}
function localInstant(day, time) {
  if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) throw Error("Expected Taiwan HH:MM:SS for " + day);
  return Date.parse(day + "T" + time + "+08:00");
}
function metrics(rows) {
  const known = rows.filter(r => r.actual != null);
  const errors = known.map(r => Math.abs(r.point - r.actual) / minute);
  const widths = rows.map(r => (r.high - r.low) / minute);
  const inside = known.filter(r => r.actual >= r.low && r.actual <= r.high).length;
  return {issued: rows.length, checked: known.length, days_checked: new Set(known.map(r => r.date)).size,
    median_abs_minutes: quantile(errors, .5), p90_abs_minutes: quantile(errors, .9),
    early_misses: known.filter(r => r.actual < r.low).length, inside_fraction: ratio(inside, known.length),
    median_width_minutes: quantile(widths, .5), max_width_minutes: widths.length ? Math.max(...widths) : null};
}
function scheduleMetrics(rows) {
  return metrics(rows.map(r => ({...r, point: r.scheduled, low: r.scheduled, high: r.end})));
}
function samplesOf(stops, input) {
  const dates = new Set(input.service_dates.map(localDate));
  if (!dates.size || dates.size !== input.service_dates.length) throw Error("Missing or duplicate service dates");
  const logged = new Map();
  for (const row of input.observations) {
    const id = JSON.stringify([row.date, row.stop]);
    if (!dates.has(row.date) || logged.has(id)) throw Error("Unexpected or duplicate visit " + id);
    logged.set(id, row);
  }
  const samples = [];
  for (const date of [...dates].sort()) {
    const weekday = new Date(date + "T00:00:00Z").getUTCDay() || 7;
    const eligible = stops.filter(r => r.days?.[input.stream]?.includes(weekday));
    // Include every scheduled target that can plausibly have an upstream 5–15 minute
    // forecast following a 45 second to four minute dwell confirmation.
    for (const target of eligible) {
      const scheduled = at(date, target.time);
      const candidates = eligible.filter((r, index) => index > 0 && r.sequence < target.sequence &&
        scheduled - at(date, r.time) >= 5 * minute && scheduled - at(date, r.time) <= 19 * minute);
      if (!candidates.length) continue;
      const id = JSON.stringify([date, target.id]);
      const row = logged.get(id);
      logged.delete(id);
      const sample = {date, scheduled, end: at(date, target.end_time), target: target.id};
      if (row?.actual != null) {
        if (!verifiedOrigins.has(row.truth_kind) || !row.truth_ref?.trim()) throw Error("Actual arrival needs independent evidence " + id);
        sample.actual = localInstant(date, row.actual);
      }
      if (row?.anchor != null) {
        const anchor = candidates.find(r => r.id === row.anchor);
        if (!anchor || !row.anchor_ref?.trim()) throw Error("Unknown or undocumented upstream dwell " + id);
        const observed = localInstant(date, row.observed);
        const issued = localInstant(date, row.issued);
        if (issued - observed < 45000 || issued - observed > 4 * minute) throw Error("Invalid dwell/issuance window " + id);
        const projection = timetableProjection(date, anchor, target, observed, issued);
        if (projection) Object.assign(sample, projection, {issued, anchor: anchor.id});
      }
      samples.push(sample);
    }
  }
  if (logged.size) throw Error("An observation has no eligible scheduled target: " + [...logged.keys()][0]);
  return samples;
}

export function evaluateArrivals(snapshot, input, split) {
  localDate(split);
  if (input.version !== 1 || !["operator_verified", "synthetic"].includes(input.evidence_kind) ||
      !input.area || !input.stream || !input.route || !input.service_calendar_ref?.trim() ||
      !snapshot.source_id || input.snapshot_source !== snapshot.source_id || !Array.isArray(input.matching_defects) ||
      !Array.isArray(input.observations)) throw Error("Invalid evaluation evidence envelope");
  const stops = snapshot.records.filter(r => r.route_id === input.route).sort((a, b) => a.sequence - b.sequence);
  if (stops.length < 2 || !stops.every((r, i) => Number.isSafeInteger(r.sequence) && Number.isFinite(at(split, r.time)) &&
      Number.isFinite(at(split, r.end_time)) && (!i || r.sequence > stops[i - 1].sequence)))
    throw Error("No verified ordered timetable for this route");
  const all = samplesOf(stops, input);
  const training = all.filter(r => r.date < split), holdout = all.filter(r => r.date >= split);
  if (!training.length || !holdout.length) throw Error("Both calibration and held-out service days are required");
  const modelBands = {}, horizon = {}, forecasts = [];
  let allSupportedBandsPass = true;
  for (const band of bands) {
    const fit = training.filter(r => r.band === band && r.actual != null);
    const validation = holdout.filter(r => r.band === band);
    const supported = fit.length >= 15 && new Set(fit.map(r => r.date)).size >= 3;
    const residuals = fit.map(r => (r.actual - r.point) / minute);
    const low = quantile(residuals, .05), high = quantile(residuals, .95);
    const pairs = new Set(fit.map(r => JSON.stringify([r.anchor, r.target])));
    const predicted = [];
    if (supported) for (const r of validation) {
      if (!pairs.has(JSON.stringify([r.anchor, r.target]))) continue;
      const range = projectedRange(r, {low, high});
      if (range && range.low > r.issued) predicted.push({...r, ...range, point: (range.low + range.high) / 2});
    }
    const app = metrics(predicted), schedule = scheduleMetrics(predicted);
    const checkedPairs = new Set(predicted.filter(r => r.actual != null).map(r => JSON.stringify([r.anchor, r.target])));
    const qualified = supported && checkedPairs.size === pairs.size && app.checked >= 10 && app.days_checked >= 3 && app.inside_fraction >= .85 &&
      app.median_abs_minutes < schedule.median_abs_minutes && app.checked >= app.issued * .85;
    // Fix bands and pairs with calibration data alone. A failing held-out band blocks
    // the whole release, so its errors cannot be discarded after examining the results.
    if (supported) {
      modelBands[band] = {low, high, pairs: [...pairs].sort().map(s => JSON.parse(s))};
      allSupportedBandsPass &&= qualified;
    }
    forecasts.push(...predicted);
    horizon[band] = {calibration_checked: fit.length, candidate_forecasts: validation.length, app, schedule, qualified};
  }
  const app = metrics(forecasts), schedule = scheduleMetrics(forecasts);
  const coverage = ratio(app.issued, holdout.length);
  const qualifies = allSupportedBandsPass && input.matching_defects.length === 0 && app.checked >= 100 && app.days_checked >= 5 &&
    app.median_abs_minutes < schedule.median_abs_minutes && app.inside_fraction >= .85 &&
    app.checked >= app.issued * .85 && coverage >= .5;
  const last = [...input.service_dates].sort().at(-1);
  const report = {area: input.area, route: input.route, stream: input.stream, evidence_kind: input.evidence_kind, split,
    calibration_visits: training.length, eligible_held_out: holdout.length, held_out_days: new Set(holdout.map(r => r.date)).size,
    horizon, app, timetable_same_visits: schedule, timetable_all_eligible: scheduleMetrics(holdout),
    forecast_coverage: coverage, matching_defects: input.matching_defects, qualifies};
  const model = qualifies && input.evidence_kind === "operator_verified" ? {version: 1, area: input.area,
    route: input.route, stream: input.stream, signature: routeSignature(stops, input.stream),
    evaluated_through: last, valid_through: new Date(Date.parse(last) + 90 * dayMs).toISOString().slice(0, 10),
    bands: modelBands} : null;
  return {report, model};
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const [schedule, evidence, split, modelFile] = process.argv.slice(2);
  if (!schedule || !evidence || !split || process.argv.length > 6)
    throw Error("Usage: node scripts/evaluate-arrivals.mjs SNAPSHOT.json EVIDENCE.json HOLDOUT_FROM [NEW_MODEL.json]");
  const read = async path => JSON.parse(await readFile(path, "utf8"));
  const {report, model} = evaluateArrivals(await read(schedule), await read(evidence), split);
  console.log(JSON.stringify(report, null, 2));
  if (modelFile) {
    if (!model) throw Error("No model qualified for release. See the evaluation report.");
    await writeFile(modelFile, JSON.stringify(model, null, 2) + "\n", {flag: "wx"});
  }
}
