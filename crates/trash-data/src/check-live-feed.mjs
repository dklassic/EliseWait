import {readFileSync} from "node:fs";
import {freshObservation, observations} from "../../trash-web/static/gps.js";
import {indexGushanEstimates} from "../../trash-web/static/gushan-live.js";

const [adapter, stamp, interval] = process.argv.slice(2);
try {
  const data = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
  let result;
  if (adapter === "kaohsiung_estimates") {
    const {runs} = indexGushanEstimates(data);
    let valid = 0;
    for (const visits of runs.values()) {
      for (const visit of visits.values()) if (visit?.validEstimate) valid++;
    }
    result = {status: data.data.length === 0 ? "valid_empty" : valid ? "windows_available" : "no_valid_windows",
      count: data.data.length, distinct_estimated_visits: valid,
      detail: "The publisher supplies no prediction timestamp."};
  } else {
    const vehicles = observations(data, adapter);
    const fresh = vehicles.filter(row => freshObservation(row, Number(interval), Date.parse(stamp))).length;
    result = {status: !vehicles.length ? "valid_empty" : fresh ? "reporting" : "no_fresh_observations",
      count: vehicles.length, fresh, newest_observation: vehicles.length ? new Date(vehicles[0].when).toISOString() : null};
  }
  process.stdout.write(JSON.stringify(result));
} catch {
  console.error("Invalid municipal live payload for " + adapter);
  process.exitCode = 1;
}
