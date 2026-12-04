import {distance} from "./stop-schedules.js";

export function consecutiveFixes(prior, next, intervalSeconds) {
  const elapsed = (next.when - prior.when) / 1000;
  return prior.id === next.id && prior.route === next.route && elapsed > 0 && elapsed <= 2 * intervalSeconds + 15 &&
    distance(next.lat, next.lon, prior.lat, prior.lon) <= 20 * elapsed + 25;
}
