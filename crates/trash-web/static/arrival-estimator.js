// Shared by the offline evaluation and the browser. All model errors and intervals are in minutes.
export const minute = 60000;
export function at(date, time) {
  return Date.parse(`${date}T${time}:00+08:00`);
}
export function routeSignature(stops, stream) {
  return JSON.stringify(stops.map(s => [s.id, s.sequence, s.time, s.end_time, s.lat, s.lon, s.days?.[stream]]));
}
export function timetableProjection(date, anchor, target, observed, issued) {
  if (!anchor || !target || target.sequence <= anchor.sequence || !Number.isFinite(observed) ||
      !Number.isFinite(issued) || observed > issued || issued - observed > 4 * minute) return null;
  const point = observed + at(date, target.time) - at(date, anchor.time);
  const lead = (point - issued) / minute;
  if (lead < 5 || lead > 15 || !Number.isFinite(lead)) return null;
  const agePadding = Math.max(0, (issued - observed - minute) / (2 * minute));
  return {point, band: lead < 10 ? "5–10" : "10–15", padding: agePadding + (lead >= 10 ? .5 : 0)};
}
export function projectedRange({point, padding}, band) {
  if (!band || ![band.low, band.high].every(Number.isFinite) || band.high < band.low) return null;
  const low = Math.floor(point / minute + band.low - padding) * minute;
  const high = Math.ceil(point / minute + band.high + padding) * minute;
  return high - low <= 6 * minute ? {low, high} : null;
}
export function arrivalPrediction(models, {area, routeStops, stop, stream, date}, anchor, observed, issued) {
  const signature = routeSignature(routeStops, stream);
  const model = models.find(m => m.version === 1 && m.area === area && m.route === stop.route_id &&
    m.stream === stream && m.signature === signature && m.evaluated_through < date && date <= m.valid_through);
  const projection = timetableProjection(date, anchor, stop, observed, issued);
  if (!model || !projection) return null;
  const band = model.bands[projection.band];
  if (!band?.pairs.some(([first, last]) => first === anchor.id && last === stop.id)) return null;
  const range = projectedRange(projection, band);
  if (!range || range.low <= issued) return null;
  const localClock = t => new Date(t + 480 * minute).toISOString().slice(11, 16);
  return {start: localClock(range.low), end: localClock(range.high), observed};
}
