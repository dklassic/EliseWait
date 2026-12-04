import {distance} from "./stop-schedules.js";

export function consecutiveFixes(prior, next, intervalSeconds) {
  const elapsed = (next.when - prior.when) / 1000;
  return prior.id === next.id && prior.route === next.route && elapsed > 0 && elapsed <= 2 * intervalSeconds + 15 &&
    distance(next.lat, next.lon, prior.lat, prior.lon) <= 20 * elapsed + 25;
}

// Keep only device reports accepted for the currently selected run and stream.
// Older positions have their own timestamps and never imply a driven street.
export function recentPositions(history, fix, intervalSeconds) {
  if (!fix || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return history.length ? [] : history;
  const last = history.at(-1);
  if (last?.id === fix.id && last.route === fix.route && last.when === fix.when &&
      last.lat === fix.lat && last.lon === fix.lon) return history;
  if (!last || !consecutiveFixes(last, fix, intervalSeconds)) return [fix];
  const cutoff = fix.when - Math.min(15 * 60, 4 * intervalSeconds) * 1000;
  return [...history.filter(point => point.when >= cutoff).slice(-3), fix];
}
