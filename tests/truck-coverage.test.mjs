import assert from "node:assert/strict";
import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {buildTruckCoverage, ministryMaterialCoverage} from "../scripts/build-truck-coverage.mjs";

const json = async path => JSON.parse(await readFile(path,"utf8"));
const period = await buildTruckCoverage("dist","2026-12-04");
const areas = new Map(period.areas.map(a=>[a.id,a]));
const kaohsiung = areas.get("kaohsiung"), taichung = areas.get("taichung");

test("published report covers all municipal authorities and agrees with release timetable and external-service scopes", async () => {
  const published = await json("dist/data/truck-coverage.json"), guide = await json("dist/data/guide.json");
  assert.equal(published.revision,guide.revision);
  assert.ok((await readFile("dist/sw.js","utf8")).includes("data/truck-coverage.json"));
  assert.deepEqual(published.areas.map(a=>a.id),guide.areas.map(a=>a.id));
  assert.equal(areas.size,22);
  for (const area of period.areas) {
    const scope = guide.areas.find(a=>a.id===area.id);
    const snapshot = await json("dist/data/snapshots/"+scope.schedule_source+".json");
    const scheduled = snapshot.records.filter(row => row.time_basis !== "superseded");
    assert.equal(area.schedule.visits,scheduled.length);
    assert.equal(area.schedule.mapped_visits,scheduled.filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lon)).length);
    assert.equal(Object.values(area.schedule.district_counts).reduce((n,d)=>n+d.visits,0)+area.schedule.unassigned_district_visits,
      area.schedule.visits);
    assert.ok(area.authority.name && area.authority.url.startsWith("https://") && area.review.next_input && area.official_lookup.url);
    for (const input of area.review.missing) assert.ok(period.missing_input_definitions[input].review_roles.length);
    assert.deepEqual(area.resident_vehicle_map_districts,guide.resident_vehicle_map.districts[area.id]??[]);
    for (const service of area.external_services) {
      assert.equal(service.geographic_schedule.visits, service.districts.reduce((n,d)=>n+area.schedule.district_counts[d].visits,0));
      assert.ok(service.source && service.url);
    }
  }
  assert.equal(period.totals.resident_vehicle_map_districts,Object.values(guide.resident_vehicle_map.districts).flat().length);
  assert.deepEqual(period.cleanbus, guide.cleanbus);
  assert.equal(period.totals.scheduled_visits,period.areas.reduce((n,a)=>n+a.schedule.visits,0));
});
test("material timetable inventory distinguishes source pages from published resident calendars in all areas", async () => {
  const certificates = (await json("data/collection-route-repeated-weekdays.json")).routes;
  const sums = {};
  for (const area of period.areas) {
    const result = area.ministry_material_timetables;
    const routes = await json(`dist/data/snapshots/ministry-routes-${area.id}.json`);
    const ordinary = (await json(`data/collection-route-weekdays/${area.id}.json`)).routes;
    const named = Object.entries(ordinary).filter(([id, t]) => t.rows.length &&
      !(certificates[id]?.checked > t.checked && routes.some(r => r[4] === id && r[10]?.length))).map(([, t]) => t);
    assert.equal(result.ordinary_routes, named.length);
    assert.equal(result.complete_ordinary_routes, named.filter(t => Object.keys(t.pages).length === t.total_pages).length);
    assert.equal(result.partial_ordinary_routes, result.ordinary_routes - result.complete_ordinary_routes);
    assert.equal(result.printed_ordinary_rows, named.reduce((n, t) => n + t.rows.length, 0));
    const repeated = routes.filter(r => {
      const certificate = certificates[r[4]], normal = ordinary[r[4]];
      return certificate && r[10]?.length && (!normal || certificate.checked > normal.checked);
    });
    assert.equal(result.certified_repeated_routes, repeated.length);
    assert.equal(result.certified_repeated_cards, repeated.reduce((n, r) => n + certificates[r[4]].cards.length, 0));
    assert.equal(result.resident_stops_with_material_calendars, result.diagram_cards_with_route_weekdays +
      result.timetable_only_stops_with_weekdays + result.individual_cards_with_weekdays);
    for (const [key, value] of Object.entries(result)) sums[key] = (sums[key] || 0) + value;
  }
  assert.deepEqual(period.totals.ministry_material_timetables, sums);
});

test("one usable record counts once and redirected local, restricted and unknown calendars do not count", () => {
  const days = {general:[1], food:[], recycling:[2]};
  const card = (id, info) => [1, "公園", "08:00", id, info];
  const fromTable = {material_days:{days}}, individual = {materials:{general:{days:[]}}, ...fromTable};
  const route = (id, stops, reason, pages) => ["區", "", "R", "", id, null, stops, "2026-12-04", reason, pages];
  const entries = [route("1", [card("11", fromTable), card("12", individual),
    card("13", {...fromTable, prefer_local:true}), card("14", {...individual, variants:[{id:"local"}]}),
    card("15", {materials:{general:{days:null}}})]),
    route("2", [card("row-1", fromTable)], null, {pages:1,total_pages:2}),
    route("3", [card("31", fromTable)], "restricted_service"), route("4", [], "empty_publisher_record")];
  const coverage = ministryMaterialCoverage(entries);
  assert.equal(coverage.ordinary_routes, null);
  assert.equal(coverage.diagram_cards_with_route_weekdays, 1);
  assert.equal(coverage.timetable_only_stops_with_weekdays, 1);
  assert.equal(coverage.individual_cards_with_weekdays, 1);
  assert.equal(coverage.resident_stops_with_material_calendars, 3);
});

test("source windows, qualified route patterns, fleet samples and independent observations have distinct units", async () => {
  assert.equal(taichung.schedule.route_ids,0);
  assert.equal(taichung.capabilities.stop_gps.route_ids,0);
  assert.equal(taichung.capabilities.ordered_progress.visits,0);
  assert.ok(taichung.capabilities.stop_gps.visits>0 && taichung.capabilities.stop_gps.visits<taichung.schedule.house_number_visits);
  assert.equal(taichung.field_evidence[0].visits.length,2);
  assert.equal(taichung.interface_replays[0].visits.length,1);
  const fixed = kaohsiung.scopes.find(s=>s.route==="小港區-配套一-1" && s.stream==="garbage");
  assert.ok(fixed.modes.city_estimate.visits && fixed.modes.stop_gps.visits);
  assert.equal(fixed.modes.ordered_progress,undefined);
  assert.ok(kaohsiung.scopes.find(s=>s.route==="鼓山區-三-1").modes.ordered_progress.visits);
  const estimates = await json("data/stop-estimate-reviews/kaohsiung.json");
  assert.ok(estimates.scopes.length);
  for (const sameRun of Map.groupBy(estimates.scopes, s => JSON.stringify([s.route,s.stream])).values()) {
    const {route,stream} = sameRun[0];
    const approved = new Set(sameRun.flatMap(s => s.visits));
    const scope = kaohsiung.scopes.find(s => s.route === route && s.stream === stream);
    assert.deepEqual(scope.modes,{city_estimate:{visits:approved.size,weekdays:[5]}});
    for (const review of sameRun) assert.ok(review.anchors.every(a => approved.has(a.stop) && a.distance_m <= 45));
  }
  const nt = areas.get("new-taipei");
  assert.equal(nt.fleet.in_app_fleet_map,true);
  assert.equal(nt.fleet.delivery,"same_origin_fleet_relay");
  assert.equal(nt.fleet.route_scoped_relay,true);
  assert.ok(nt.fleet.timetable_route_lookup.routes > nt.capabilities.ordered_progress.route_ids);
  assert.ok(nt.fleet.timetable_route_lookup.visits <= nt.schedule.visits && nt.fleet.timetable_route_lookup.visits > 26000);
  assert.ok(nt.field_evidence[0].matched_routes>=25);
  assert.ok(nt.field_evidence[0].distinct_matched_visits>nt.field_evidence[0].matched_routes);
  assert.ok(nt.capabilities.ordered_progress.visits>nt.field_evidence[0].distinct_matched_visits);
  assert.ok(areas.get("chiayi-city").field_evidence.some(item=>item.kind==="field_fleet_read" && item.vehicles===41));
  const chiayi = areas.get("chiayi-city");
  const fieldLane = chiayi.field_evidence.find(item=>item.kind==="field_gps_near_named_lane");
  assert.equal(fieldLane.visits.length,1);
  assert.equal(fieldLane.candidate_house_numbers,15);
  const motion = chiayi.field_evidence.find(item=>item.kind==="field_street_motion");
  assert.equal(motion.accepted_distinct_device_fixes,3);
  assert.equal(motion.independently_timestamped_pickup_events,0);
  assert.equal(chiayi.capabilities.ordered_progress.visits,0);
  assert.equal(chiayi.capabilities.stop_gps.visits, chiayi.fleet.browser_status==="verified" ? 3 : 0);
  assert.equal(chiayi.reviewed_bindings.find(b=>b.route===motion.route).visits,2);
  assert.equal(areas.get("kinmen").review.rights_evidence,"https://data.gov.tw/suggests/83475");
});
test("removing or expiring approvals removes eligible visits while historical field evidence stays dated", async () => {
  const future = await buildTruckCoverage("dist","2040-01-02");
  const tainan = future.areas.find(a=>a.id==="tainan");
  assert.equal(tainan.capabilities.stop_gps.visits,0);
  assert.equal(tainan.capabilities.ordered_progress.visits,0);
  assert.ok(tainan.field_evidence.length && tainan.reviewed_bindings.some(r=>r.valid_through < "2040-01-02"));
  if (!(await json("dist/arrival-models.json")).length) assert.equal(period.totals.capabilities.app_estimate.visits,0);
});


test("a withdrawn visit remains in the public snapshot and leaves current counts and city-estimate coverage", async t => {
  const stage = await mkdtemp(join(tmpdir(), "elise-withdrawn-coverage-"));
  t.after(() => rm(stage, {recursive:true, force:true}));
  await cp("dist/data", join(stage, "data"), {recursive:true});
  for (const name of ["arrival-models.json", "location-boundaries.json"])
    await cp("dist/" + name, join(stage, name));
  const guide = await json(join(stage, "data/guide.json"));
  const city = guide.areas.find(a => a.id === "kaohsiung");
  const url = join(stage, "data/snapshots", city.schedule_source + ".json");
  const snapshot = await json(url);
  const registered = city.city_estimate_scopes[0].visits[0];
  const row = snapshot.records.find(r => r.id === registered);
  row.time_basis = "superseded";
  await writeFile(url, JSON.stringify(snapshot));
  const withdrawn = await buildTruckCoverage(stage, "2026-12-04");
  const county = withdrawn.areas.find(a => a.id === "kaohsiung");
  assert.equal(withdrawn.totals.scheduled_visits, period.totals.scheduled_visits - 1);
  assert.equal(county.schedule.district_counts[row.district].visits, kaohsiung.schedule.district_counts[row.district].visits - 1);
  assert.equal(county.capabilities.city_estimate.visits, kaohsiung.capabilities.city_estimate.visits - 1);
  assert.deepEqual(county.field_evidence, kaohsiung.field_evidence);
  assert.equal((await json(url)).records.find(r => r.id === registered).time, row.time);
});
