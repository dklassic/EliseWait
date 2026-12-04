// Build the public report from the exact guide and snapshots offered in this release.
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {offsetDate, weekday} from "../crates/trash-web/static/common.js";
import {junctionStreets, ministryJunction} from "../crates/trash-web/static/junction-lookup.js";
import {eligible} from "../crates/trash-web/static/stop-schedules.js";
import {newTaipeiOrderedRun, sameReviewedNewTaipeiRun} from "../crates/trash-web/static/new-taipei-live.js";
import {tainanTrip, tainanAssignments} from "../crates/trash-web/static/tainan-live.js";
import {taichungVisit} from "../crates/trash-web/static/taichung-live.js";
import {scopedCityEstimate} from "../crates/trash-web/static/gushan-live.js";
import {routeSignature} from "../crates/trash-web/static/arrival-estimator.js";

const read = async path => JSON.parse(await readFile(path, "utf8"));
const modes = ["stop_gps", "ordered_progress", "city_estimate", "app_estimate"];
const pinned = row => Number.isFinite(row.lat) && Number.isFinite(row.lon);
const datesOf = date => Array.from({length: 7}, (_, i) => offsetDate(date, i));
const sorted = values => [...values].sort();
function group(rows, key) {
  const result = new Map();
  for (const row of rows) {
    const id = row[key];
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
}
function hasRoute(area, row) {
  // Taichung's IDs hash address/plate/service groups. A Kaohsiung zone with an
  // empty trip also cannot identify a scheduled run.
  return area.id !== "taichung" && !!row.route_id && (area.id !== "kaohsiung" || !!row.run || /^E\d{8}$/.test(row.route_id));
}
function counts(area, rows) {
  return {visits: rows.length, route_ids: new Set(rows.filter(r => hasRoute(area, r)).map(r => r.route_id)).size,
    junction_lookup_candidates: rows.filter(row => junctionStreets(row, area.id)).length,
    mapped_visits: rows.filter(pinned).length, house_number_visits: rows.filter(r => r.point_basis === "house_number").length};
}
function approved(guide, id) {
  return guide.live[id]?.status === "verified";
}
async function releasedScopes(guide, area, stops, dates, models) {
  const calendar = guide.calendars[area.id];
  const allowed = (row,date,stream) => eligible(row, date, stream, [], calendar, guide.daily_routes[area.id]?.reported_streams);
  const routes = group(stops, "route_id"), scopes = new Map(), all = {};
  for (const mode of modes) all[mode] = {routes: new Set(), visits: new Set(), streams: new Set()};
  function add(mode, route, stream, visits, date) {
    if (!visits.length) return;
    const key = JSON.stringify([route, stream]);
    if (!scopes.has(key)) scopes.set(key, {route, stream, districts: new Set(), modes: {}});
    const scope = scopes.get(key);
    const state = scope.modes[mode] ??= {ids: new Set(), dates: new Set()};
    state.dates.add(date);
    all[mode].streams.add(stream);
    if (route) all[mode].routes.add(route);
    for (const row of visits) {
      state.ids.add(row.id);
      all[mode].visits.add(row.id);
      if (row.district) scope.districts.add(row.district);
    }
  }
  if (area.id === "chiayi-city" && approved(guide, area.live_source)) {
    const {chiayiTrips, chiayiVisit} = await import("../crates/trash-web/static/chiayi-live.js");
    for (const trip of chiayiTrips(area)) {
      const selected = routes.get(trip.route_id) || [];
      for (const date of dates) {
        const matched = selected.filter(row => allowed(row,date,"garbage") && chiayiVisit(area,row,date,"general"));
        add("stop_gps",trip.route_id,"garbage",matched,date);
      }
    }
  }
  if (area.id === "taichung" && approved(guide, area.live_source)) {
    for (const date of dates) {
      // Static prerequisites only. Competition between same-plate windows,
      // exact village, actual fix age/time and distance are checked at runtime.
      const candidates = stops.filter(row => allowed(row,date,"garbage") && taichungVisit(row, [row], date, "general"));
      add("stop_gps", null, "garbage", candidates, date);
    }
  }
  if (area.id === "new-taipei" && area.route_relay?.status === "verified" && guide.live[area.live_source || area.fallback_live_source]) {
    for (const route of area.route_relay.routes) {
      const rows = [...(routes.get(route) || [])].sort((a,b) => a.sequence-b.sequence);
      for (const date of dates) {
        const active = rows.filter(r => allowed(r, date, "garbage"));
        if (!newTaipeiOrderedRun(active) || !sameReviewedNewTaipeiRun(area.route_relay.reviewed_weekday, rows, active)) continue;
        add("stop_gps", route, "garbage", active, date);
        add("ordered_progress", route, "garbage", active, date);
      }
    }
  }
  if (area.id === "tainan" && approved(guide, area.live_source)) {
    for (const date of dates) for (const assignment of tainanAssignments(area, date)) {
      const rows = routes.get(assignment.route_id) || [];
      const selected = rows.find(r => r.id === assignment.visits[0].stop);
      const trip = selected && tainanTrip(area, selected, rows, date);
      if (!trip) continue;
      const active = trip.stops.filter(r => allowed(r, date, "garbage"));
      add("stop_gps", trip.route_id, "garbage", active, date);
      if (trip.ordered_progress !== false && active.length > 1) add("ordered_progress", trip.route_id, "garbage", active, date);
    }
  }
  if (area.id === "kaohsiung" && approved(guide, area.arrivals_source)) {
    for (const scope of area.city_estimate_scopes || []) {
      const rows = routes.get(scope.route) || [];
      for (const date of dates) add("city_estimate", scope.route, scope.stream,
        rows.filter(r => allowed(r,date,scope.stream) && scopedCityEstimate([scope],r,date,scope.stream)),date);
    }
    for (const route of area.arrival_routes) {
      const rows = [...(routes.get(route) || [])].sort((a,b) => a.sequence-b.sequence);
      const key = row => JSON.stringify([row.village, row.addr, row.time, row.end_time]);
      const unique = new Set(), duplicates = new Set();
      for (const row of rows) { if (unique.has(key(row))) duplicates.add(key(row)); unique.add(key(row)); }
      for (const stream of area.arrival_streams[route]) for (const date of dates) {
        const active = rows.filter(r => r.days?.[stream]?.includes(weekday(date)) && allowed(r,date,stream) && !duplicates.has(key(r)));
        add("city_estimate", route, stream, active, date);
        if (!approved(guide, area.live_source)) continue;
        const mapped = active.filter(pinned);
        const ordered = active.length >= 2 && mapped.length === active.length &&
          new Set(mapped.map(r => JSON.stringify([r.lat,r.lon]))).size === active.length &&
          active.every((r,i) => r.route_order_known !== false && r.route_complete !== false && r.end_time &&
            (!i || (r.sequence > active[i-1].sequence && r.time >= active[i-1].end_time)));
        if (ordered) {
          add("stop_gps", route, stream, active, date);
          add("ordered_progress", route, stream, active, date);
          for (const model of models) {
            if (model.version !== 1 || model.area !== area.id || model.route !== route || model.stream !== stream ||
              model.evaluated_through >= date || model.valid_through < date || model.signature !== routeSignature(rows, stream)) continue;
            const targets = new Set(Object.values(model.bands).flatMap(band => band.pairs.map(pair => pair[1])));
            add("app_estimate", route, stream, active.filter(r => targets.has(r.id)), date);
          }
        } else {
          add("stop_gps", route, stream, mapped.filter(r => r.route_order_known === false || r.route_complete === false), date);
        }
      }
    }
  }
  const totals = Object.fromEntries(modes.map(mode => [mode, {
    route_ids: all[mode].routes.size, visits: all[mode].visits.size, streams: sorted(all[mode].streams)}]));
  return {capabilities: totals, visitSets:all, scopes: [...scopes.values()].map(scope => ({
    route: scope.route, stream: scope.stream, districts: sorted(scope.districts),
    modes: Object.fromEntries(Object.entries(scope.modes).map(([mode, state]) => [mode,
      {visits: state.ids.size, weekdays: [...new Set([...state.dates].map(weekday))].sort()}]))}))};
}
const labels = {
  schedule: "Obtain the full licensed register with stable visit IDs, coordinates, order and material weekdays.",
  position: "Obtain timestamped vehicle positions with reuse terms and dated route/stream assignments, including substitutes.",
  progress: "Verify ordered stops and consecutive on-service GPS matches for additional runs and material variants.",
  city_estimate: "Check published visit-specific forecasts for an issue time, service date and supported materials.",
  app_estimate: "Obtain independent arrival outcomes and prospectively logged forecasts. Evaluate the timetable baseline on held-out service dates.",
};
function reviewedBindings(area, models, samples) {
  const reviews = [];
  if (area.route_relay) {
    const audit = samples.find(s => s.kind === "field_ordered_progress");
    reviews.push({mode:"route_relay", routes:area.route_relay.routes, stream:"garbage",
      reference_weekday:area.route_relay.reviewed_weekday, status:area.route_relay.status,
      withheld_after_timetable_change:area.route_relay.changed_timetables || [],
      ...(audit ? {sample_date:audit.date,sample_reference:audit.reference} : {})});
  }
  for (const trip of area.assigned_trips || (area.assigned_trip ? [{...area.assigned_trip,enabled:true}] : [])) {
    reviews.push({mode:"published_vehicle_assignment", route:trip.route_id, stream:"garbage",enabled:trip.enabled,
      visits:trip.visits.length, weekdays:trip.weekdays, reviewed_on:trip.reviewed, valid_through:trip.review_until,
      ...(trip.ordered_progress === false ? {ordered_progress:false} : {}),
      sources:[trip.source_url,...(trip.sources || [])]});
  }
  if (area.arrival_routes) {
    for (const scope of area.city_estimate_scopes || []) {
      reviews.push({mode:"city_estimate_only",route:scope.route,stream:scope.stream,visits:scope.visits.length,
        weekday:scope.weekday,reviewed_on:scope.reviewed_on,plate:scope.plate});
    }
    for (const route of area.arrival_routes) {
      const sample = samples.find(s => s.route === route);
      reviews.push({mode:"city_window_match",route,streams:area.arrival_streams[route],
        ...(sample ? {sample_date:sample.date,sample_reference:sample.reference} : {})});
    }
  }
  if (area.chiayi_trip) {
    const trip = area.chiayi_trip;
    reviews.push({mode:"field_verified_stops", route:trip.route_id, stream:"garbage",
      visits:trip.stops.length, reviewed_on:trip.reviewed, valid_through:trip.review_until,
      sources:[...new Set(trip.stops.map(stop=>stop.source_url).filter(Boolean))]});
  }
  if (area.chiayi_street_trip) {
    const trip = area.chiayi_street_trip;
    reviews.push({mode:"field_verified_street_motion",route:trip.route_id,stream:"garbage",
      visits:trip.stops.filter(stop=>stop.point).length,weekdays:trip.weekdays,reviewed_on:trip.reviewed,
      valid_through:trip.review_until,sources:[trip.source_url,...trip.sources]});
  }
  if (area.id === "taichung") {
    const sample = samples.find(s => s.kind === "field_stop_gps");
    reviews.push({mode:"unique_plate_and_address_window",stream:"garbage",
      ...(sample ? {sample_date:sample.date,sample_reference:sample.reference} : {})});
  }
  for (const model of models.filter(m => m.area === area.id)) {
    reviews.push({mode:"app_estimate",route:model.route,stream:model.stream,evaluated_through:model.evaluated_through,
      valid_through:model.valid_through, evaluated_targets:new Set(Object.values(model.bands).flatMap(b=>b.pairs.map(p=>p[1]))).size});
  }
  return reviews;
}

function verifiedFeed(guide, area, available) {
  const id = area.live_source || area.fallback_live_source;
  const feed = guide.live[id];
  if (!feed) return available ? {published_feed:available, browser_status:"unverified", in_app_fleet_map:false, route_scoped_relay:false} : null;
  const direct = !!area.live && feed.status === "verified";
  const relay = area.route_relay?.status === "verified" && area.route_relay.routes.length > 0;
  const delivery = direct && feed.url?.startsWith("/") ? "same_origin_fleet_relay" : direct ? "direct_browser_fleet" :
    relay ? "same_origin_route_relay" : "available_source";
  return {source: id, catalog: feed.catalog, delivery, ...(available ? {published_feed:available} : {}), checked: feed.checked, browser_status: feed.status,
    in_app_fleet_map: direct, route_scoped_relay: relay, source_read_evidence: feed.evidence};
}
export function streetPathCoverage(entries, dates) {
  const paths = entries.map(({route,run,stream,weekdays,valid_from,valid_through,source_url}) =>
      ({route,run,stream,weekdays,valid_from,valid_through,source_url}));
  const currentPaths = paths.filter(path => dates.some(date => date >= path.valid_from && date <= path.valid_through &&
      path.weekdays.includes(new Date(date + "T12:00:00+08:00").getUTCDay() || 7)));
  return {variants:paths.length, variants_in_period:currentPaths.length, scopes:paths};
}

function ministryDiagramCoverage(entries) {
  const checked = entries.filter(row => Array.isArray(row[6]) && !row[9]);
  const indexed = checked.filter(row => row[6].length > 0);
  const stops = indexed.flatMap(row => row[6]);
  const withoutStops = {};
  for (const row of checked) {
    if (row[8]) withoutStops[row[8]] = (withoutStops[row[8]] || 0) + 1;
  }
  const dates = checked.map(row => row[7]).filter(Boolean).sort();
  return {
    routes_checked:checked.length, routes_with_stops:indexed.length,
    districts_with_stops:[...new Set(indexed.map(row => row[0]))].sort(),
    routes_without_stops:withoutStops,
    stops_with_individual_timetables:stops.filter(card => card[4]?.materials).length,
    stops_with_route_weekdays:stops.filter(card => card[4]?.material_days).length,
    checked_from:dates[0] || null, checked_through:dates.at(-1) || null
  };
}

const materialSourceFields = ["ordinary_routes", "complete_ordinary_routes", "partial_ordinary_routes",
  "printed_ordinary_rows", "certified_repeated_routes", "certified_repeated_cards"];

export function ministryMaterialCoverage(entries, publishedSources) {
  // Older built sites lack the source inventory. Their displayed stop calendars still count.
  const result = Object.fromEntries(materialSourceFields.map(key => [key, publishedSources?.[key] ?? null]));
  let diagram = 0, fallback = 0, individual = 0;
  for (const route of entries) {
    if (route[8]) continue;
    for (const [, , , , info] of route[6] || []) {
      if (!info || info.prefer_local || info.variants?.length) continue;
      // Match the resident preview's precedence. Explicit empty weekday arrays also carry information.
      if (info.materials) {
        if (Object.values(info.materials).some(material => Array.isArray(material.days))) individual++;
      } else if (Object.values(info.material_days?.days || {}).some(Array.isArray)) {
        if (route[9]) fallback++;
        else diagram++;
      }
    }
  }
  return {...result, diagram_cards_with_route_weekdays:diagram, timetable_only_stops_with_weekdays:fallback,
    individual_cards_with_weekdays:individual, resident_stops_with_material_calendars:diagram + fallback + individual};
}

export async function buildTruckCoverage(stage, asOf) {
  const data = join(stage, "data"), guide = await read(join(data, "guide.json"));
  const metadata = await read(new URL("../data/truck-coverage-evidence.json", import.meta.url));
  const models = await read(join(stage,"arrival-models.json"));
  const boundaries = await read(join(stage,"location-boundaries.json"));
  const map = guide.resident_vehicle_map, dates = datesOf(asOf);
  if (new Set(guide.areas.map(a => a.id)).size !== Object.keys(metadata.contacts).length)
    throw Error("Municipal authority coverage differs from release guide");
  const areas = [];
  for (const area of guide.areas) {
    const contact = metadata.contacts[area.id];
    if (!contact) throw Error("No authority for " + area.id);
    const snap = area.schedule_source ? await read(join(data, "snapshots", area.schedule_source + ".json")) : null;
    const stops = (snap?.records || []).filter(row => row.time_basis !== "superseded" &&
      (!row.service_year || row.service_year === Number(asOf.slice(0, 4))));
    const byDistrict = group(stops,"district");
    const {capabilities, scopes, visitSets} = await releasedScopes(guide, area, stops, dates, models);
    const sources = guide.source_records, districts = Object.keys(boundaries.districts[area.id] || {});
    const schedule = {...counts(area, stops), source: snap?.source_id ?? null, publisher: snap?.publisher ?? null,
      catalog: snap?.catalog ?? null, retrieved_at: snap?.retrieved_at ?? null,
      scope:area.schedule_partial ? "selected_routes" : area.schedule_districts?.length ? "selected_districts" : "municipal_release",
      unassigned_district_visits: (byDistrict.get("") || []).length,
      district_counts: Object.fromEntries(sorted(new Set([...districts, ...byDistrict.keys()].filter(Boolean))).map(district =>
        [district, counts(area, byDistrict.get(district) || [])]))};
    const missing = [];
    if (area.schedule_partial || !stops.length || schedule.mapped_visits < stops.length) missing.push("schedule");
    if (capabilities.stop_gps.visits < stops.length || !stops.length) missing.push("position");
    if (capabilities.ordered_progress.visits < stops.length || !stops.length) missing.push("progress");
    if (capabilities.city_estimate.visits < stops.length || !stops.length) missing.push("city_estimate");
    if (capabilities.app_estimate.visits < stops.length || !stops.length) missing.push("app_estimate");
    const obs = (metadata.observations[area.id] || []).map(sample => {
      const routes = Object.entries(sample.observed_sequences_by_route || {});
      return routes.length ? {...sample, matched_routes:routes.length,
        distinct_matched_visits:routes.reduce((n,[,seq])=>n+new Set(seq).size,0)} : sample;
    });
    const serviceAreas = (area.operator_services || []).map(op => {
      const local = op.districts.flatMap(d => byDistrict.get(d) || []);
      return {name:op.en,url:op.url,districts:op.districts,source:op.source_url || op.url,
        geographic_schedule:counts(area,local),
        geographic_eligible_visits:Object.fromEntries(modes.map(mode => [mode,local.filter(r=>visitSets[mode].visits.has(r.id)).length]))};
    });
    const fleet = verifiedFeed(guide,area,metadata.available_fleets?.[area.id]);
    if (area.id === "new-taipei" && fleet?.in_app_fleet_map) {
      const eligibleRows = stops.filter(row => /^\d{6}$/.test(row.route_id) && dates.some(date =>
        eligible(row,date,"garbage",[],guide.calendars[area.id],guide.daily_routes[area.id]?.reported_streams)));
      fleet.timetable_route_lookup = {routes:new Set(eligibleRows.map(r => r.route_id)).size, visits:eligibleRows.length,
        districts:new Set(eligibleRows.map(r => r.district).filter(Boolean)).size, stream:"garbage"};
    }
    const ministryRoutes = await read(join(data,"snapshots","ministry-routes-" + area.id + ".json"));
    const tableRoutes = ministryRoutes.filter(row => row[9]);
    const tableStops = tableRoutes.flatMap(row => row[6]);
    areas.push({id:area.id,name:area.name_en,authority:{name:contact.name,url:contact.url}, schedule,
      ministry_diagrams:ministryDiagramCoverage(ministryRoutes),
      ministry_material_timetables:ministryMaterialCoverage(ministryRoutes, area.ministry_material_sources),
      ministry_junction_candidates:ministryRoutes.reduce((n, row) => n + (row[6] || []).filter(card => ministryJunction(area, row[0], card)).length, 0),
      ministry_route_tables:{routes:tableRoutes.length, stops:tableStops.length,
        stops_with_weekdays:tableStops.filter(stop => stop[4]?.material_days).length,
        partial_routes:tableRoutes.filter(row => row[9].pages < row[9].total_pages).length},
      ministry_route_entries:area.ministry_route_entries,
      ministry_published_stop_cards:area.ministry_published_stop_cards || 0,
      ministry_stop_card_previews:stops.filter(r=>area.ministry_stop_card_ids?.[r.id]).length,
      published_street_paths:streetPathCoverage(snap?.street_shapes || [],dates),
      fleet, capabilities, scopes,
      reviewed_bindings:reviewedBindings(area,models,obs), field_evidence:obs,
      interface_replays:metadata.replays[area.id] || [],
      official_lookup:{url:area.tracker_url,source:area.evidence_url,checked:sources[area.tracker_url]?.app_checked},
      ...(area.cleanbus_routes ? {cleanbus_route_status_pages:area.cleanbus_routes.map(page =>
        ({route:page.route,provider_route:page.label,visits:page.visits.length,stream:"garbage",url:page.url}))} : {}),
      ...(area.official_status_routes ? {official_route_status_pages:area.official_status_routes.map(service =>
        ({route:service.route, url:service.url, timetable:service.source_url, stream:"garbage",
          ...(service.district ? {picker_district:service.district, picker_label:service.picker_label || service.label} : {}),
          ...(service.weekdays ? {weekdays:service.weekdays} : {}),
          visits:stops.filter(row => service.visits.includes(row.id)).length}))} : {}),
      ...(area.official_stop_status ? {official_stop_status_pages:area.official_stop_status.stops.map(stop =>
        ({visit:stop.id,route:stop.route_id,district:stop.district,url:stop.url,stream:"garbage",
          timetable:area.official_stop_status.source_url,reviewed:area.official_stop_status.reviewed,
          ...(area.official_stop_status.weekdays ? {weekdays:area.official_stop_status.weekdays} : {}),
          review_through:area.official_stop_status.review_through}))} : {}),
      external_services:serviceAreas,
      resident_vehicle_map_districts:map.districts[area.id] || [], review:{next_input:contact.next_input, missing,
        ...(contact.rights_evidence ? {rights_evidence:contact.rights_evidence} : {})}});
  }
  const sum = f => areas.reduce((n,a) => n + f(a), 0);
  const materialTotals = Object.fromEntries(Object.keys(areas[0].ministry_material_timetables).map(key => [
    key, areas.some(area => area.ministry_material_timetables[key] === null) ? null : sum(area => area.ministry_material_timetables[key])
  ]));
  const totals = {municipalities:areas.length, ministry_material_timetables:materialTotals, ministry_route_entries:sum(a=>a.ministry_route_entries),
    ministry_diagrams_checked:sum(a=>a.ministry_diagrams.routes_checked),
    ministry_diagrams_with_stops:sum(a=>a.ministry_diagrams.routes_with_stops),
    ministry_stops_with_route_weekdays:sum(a=>a.ministry_diagrams.stops_with_route_weekdays),
    ministry_stops_with_individual_timetables:sum(a=>a.ministry_diagrams.stops_with_individual_timetables),
    ministry_junction_candidates:sum(a=>a.ministry_junction_candidates),
    ministry_table_routes:sum(a=>a.ministry_route_tables.routes),
    ministry_table_stops:sum(a=>a.ministry_route_tables.stops),
    ministry_published_stop_cards:sum(a=>a.ministry_published_stop_cards),
    ministry_stop_card_previews:sum(a=>a.ministry_stop_card_previews),
    published_street_path_variants:sum(a=>a.published_street_paths.variants),
    street_path_variants_in_period:sum(a=>a.published_street_paths.variants_in_period), published_fleet_sources:sum(a=>Number(!!a.fleet)),
    in_app_fleet_maps:sum(a=>Number(a.fleet?.in_app_fleet_map === true)), scheduled_visits:sum(a=>a.schedule.visits), route_ids:sum(a=>a.schedule.route_ids),
    junction_lookup_candidates:sum(a=>a.schedule.junction_lookup_candidates),
    mapped_visits:sum(a=>a.schedule.mapped_visits), house_number_visits:sum(a=>a.schedule.house_number_visits),
    resident_vehicle_map_districts:sum(a=>a.resident_vehicle_map_districts.length),
    resident_vehicle_map_areas:sum(a=>Number(a.resident_vehicle_map_districts.length>0)),
    capabilities:Object.fromEntries(modes.map(m=>[m,{municipalities:sum(a=>Number(a.capabilities[m].visits>0)),
      route_ids:sum(a=>a.capabilities[m].route_ids), visits:sum(a=>a.capabilities[m].visits)}]))};
  return {version:1, revision:guide.revision, eligibility_period:{from:dates[0],through:dates.at(-1),timezone:"Asia/Taipei"},
    authority_directory:{url:metadata.authority_source,checked:metadata.authority_checked},
    review_roles:{operator_liaison:"Check the listed authority’s or township team’s published reuse terms and dispatch information.",
      data_reviewer:"Verify sources, active assignments, clocks and replay against the published visits.",
      release_maintainer:"Review held-out model results and enable or withdraw each route and stream."},
    missing_input_definitions:Object.fromEntries(Object.entries(labels).map(([id, action]) => [id, {action,
      review_roles:id === "app_estimate" ? ["data_reviewer","release_maintainer"] : ["operator_liaison","data_reviewer"]}])),
    ministry_route_directory:guide.ministry_route_directory,
    resident_vehicle_map:{name:map.name,url:map.url,checked:map.checked},cleanbus:guide.cleanbus,totals,areas};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [stage, providedDate] = process.argv.slice(2);
  if (!stage || process.argv.length > 4) throw Error("Usage: node scripts/build-truck-coverage.mjs STAGED_SITE [YYYY-MM-DD]");
  const date = providedDate || new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei"}).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || offsetDate(date,0) !== date) throw Error("Invalid release date");
  const report = await buildTruckCoverage(stage,date);
  await writeFile(join(stage,"data/truck-coverage.json"),JSON.stringify(report)+"\n");
}
