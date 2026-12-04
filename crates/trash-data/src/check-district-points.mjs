import { readFileSync } from "node:fs";
import { resolveHomePosition } from "../../trash-web/static/location-boundaries.js";

const boundaries = JSON.parse(readFileSync(
  new URL("../../trash-web/static/location-boundaries.json", import.meta.url), "utf8"
));
const points = JSON.parse(readFileSync(0, "utf8"));
const mismatches = [];
for (const [index, [district, lat, lon]] of points.entries()) {
  if (lat === null && lon === null) continue;
  const location = resolveHomePosition(boundaries, lat, lon);
  if (location?.area !== process.argv[2] || location.district !== district) mismatches.push(index);
}
process.stdout.write(JSON.stringify(mismatches));
