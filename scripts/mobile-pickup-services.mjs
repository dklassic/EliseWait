import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {offsetDate, state, weekday} from "../crates/trash-web/static/common.js";
import {taoyuanStopPicker, tainanStopStatus, hsinchuStopStatus, keelungRouteStatus, countyRoutePicker, cleanbusRouteStatus} from "../crates/trash-web/static/pickup-services.js";

const label = (zh, en) => ({"zh-Hant-TW":zh, en});
const decode = value => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, key) =>
  ({amp:"&",lt:"<",gt:">",quot:'"', "#39":"'"}[key]));

export function districtPickups(guide, area) {
  const calendar = guide.calendars?.[area.id] || {};
  const liveMap = guide.resident_vehicle_map;
  const cleanbus = guide.cleanbus;
  const covered = cleanbus?.map_districts?.[area.id] || [];
  const towns = new Set(["", ...(calendar.district || []).map(row => row.name), ...Object.keys(guide.daily_routes?.[area.id]?.district_names || {}),
    ...(area.operator_services || []).flatMap(s => s.districts), ...(liveMap?.districts?.[area.id] || []), ...covered,
    ...(cleanbus?.app_regions || []).filter(r => r.area === area.id).map(r => r.region)]);
  return Object.fromEntries([...towns].filter(t => typeof t === "string").map(district => {
    const links = [];
    const add = (url, title, note) => { if (typeof url === "string" && url.startsWith("https://") && !links.some(link => link.url === url)) links.push({url,title,note}); };
    const operator = area.operator_services?.find(s => s.districts.includes(district));
    if (operator) add(operator.url, label(operator.zh,operator.en));
    const local = calendar.district?.find(r => r.name === district);
    for (const publication of [...(calendar.pickup_link || []), ...(local?.pickup_link || [])]) add(publication.source_url, publication.label);
    for (const ref of [local,...(local?.weekday_service || [])]) if (ref) add(ref.source_url, ref.scope || label("官方收運班表","Official pickup timetable"));
    if (liveMap?.districts?.[area.id]?.includes(district)) {
      const county=liveMap.menu_names[area.name_zh] || area.name_zh, town=liveMap.menu_names[district] || district;
      add(liveMap.url,label(liveMap.name+" 車輛地圖",liveMap.name+" vehicle map"),label(`在區域設定選擇 ${county}、${town}。`,`Choose ${county} and ${town} in 區域設定, then search.`));
    }
    if (covered.includes(district)) add(cleanbus.map_url,label("清運e點通車輛地圖","清運e點通 vehicle map"),
      label(`請選擇 ${area.name_zh}${district}。`,`Choose ${area.name_zh}${district} in the official map.`));
    else {
      const app=cleanbus?.app_regions?.find(r=>r.area===area.id && [area.name_zh,district].includes(r.region));
      for (const store of app?.stores || []) add(cleanbus[store+"_url"],label("清運e點通 · "+(store==="android"?"Google Play":"App Store"),"清運e點通 · "+(store==="android"?"Google Play":"App Store")));
    }
    add(area.tracker_url,label("官方清運查詢","Official pickup lookup"));
    return [district,links];
  }));
}

// Evaluate the web's reviewed stop/route matchers at publication time. Compile only actionable
// links. Dates, weekdays and material remain gates when the native client displays an action.
export function stopPickups(area, records) {
  const byId = new Map(records.map(row=>[row.id,row])), output = {};
  function compile(render, ids, start, end, stream="general") {
    if (!start) return;
    for (const id of ids || []) {
      const row=byId.get(id);
      if (!row) continue;
      let action;
      for (let i=0;i<7;i++) {
        const date=offsetDate(start,i);
        if (end && date>end) continue;
        const previous=state.lang;
        try {
          const parts={};
          for (const lang of ["zh-Hant-TW","en"]) {
            state.lang=lang;
            const html=render(area,row,stream,date,date);
            if (!html) break;
            const match=html.match(/<a[^>]* href="([^"]+)"[^>]*>([^<]+)<\/a>\s*<p[^>]*>([^<]*)<\/p>/);
            if (!match) throw Error("Reviewed pickup action has unexpected structure: "+row.id);
            parts[lang]={url:decode(match[1]), title:decode(match[2]).replace(/\s*↗\s*$/, ""),note:decode(match[3])};
          }
          if (!parts.en) continue;
          action ??= {url:parts.en.url,title:label(parts["zh-Hant-TW"].title, parts.en.title),note:label(parts["zh-Hant-TW"].note,parts.en.note),
            from:start, through:end, days:[], stream};
          action.days.push(weekday(date));
        } finally { state.lang=previous; }
      }
      if (action) (output[id] ??=[]).push(action);
    }
  }
  for (const scope of area.official_stop_pickers || []) compile(taoyuanStopPicker, scope.visits, scope.reviewed,scope.review_through,scope.stream==="garbage"?"general":scope.stream);
  const status=area.official_stop_status;
  if (status) compile(area.id==="tainan"?tainanStopStatus:hsinchuStopStatus,status.stops.map(s=>s.id),status.reviewed,status.review_through);
  for (const s of area.official_status_routes || []) {
    if (area.id==="keelung") for (const id of s.visits) compile(keelungRouteStatus,[id],byId.get(id)?.days_correction?.garbage?.verified_from);
    else compile(countyRoutePicker,s.visits,s.reviewed,s.review_through);
  }
  for (const s of area.cleanbus_routes || []) compile(cleanbusRouteStatus,s.visits,s.checked,s.review_through);
  return output;
}

const read = async file => JSON.parse(await readFile(file));

export async function regionalMetadata(release, guide, area) {
  const id = area.id;
  return {
      id,
      calendar: guide.calendars[id],
      daily_routes: guide.daily_routes[id],
      bulky: guide.bulky_areas.includes(id) ? await read(join(release, "data/bulky", id + ".json")) : null,
      fleet: guide.live[area.live_source] ?? null,
      live_review: {
        route_relay: area.route_relay, assigned_trips: area.assigned_trips, chiayi_trip: area.chiayi_trip,
        chiayi_street_trip: area.chiayi_street_trip, city_estimate_scopes: area.city_estimate_scopes,
        estimates: guide.live[area.arrivals_source],
        arrival_routes: area.arrival_routes, arrival_streams: area.arrival_streams,
        arrival_models: id === "kaohsiung" ? await read(join(release, "arrival-models.json")) : undefined,
      },
  };
}

// Older installed region packs have no pickup_actions. Only attach this release's
// operator evidence if every byte of the earlier region matches the current inputs.
export async function stageCompatiblePickups(release, guide, output) {
  const dir = join(output, "pickup-compat");
  await mkdir(dir, {recursive:true});
  for (const area of guide.areas) {
    const file = join(dir, area.id + ".json");
    if (!(area.official_stop_pickers || area.official_stop_status || area.official_status_routes || area.cleanbus_routes)) {
      await writeFile(file, "{}");
      continue;
    }
    const snapshots = {};
    for (const kind of ["schedule","facilities","bins","clothing_bins"]) {
      const name = area[kind + "_source"];
      if (!name) continue;
      if (!/^[a-z0-9-]+$/.test(name)) throw Error("Invalid snapshot name");
      snapshots[kind] = await read(join(release, "data/snapshots", name + ".json"));
    }
    const legacy = {...await regionalMetadata(release, guide, area), snapshots};
    const digest = createHash("sha256").update(JSON.stringify(legacy)).digest("hex");
    await writeFile(file, JSON.stringify({digest, actions:stopPickups(area,snapshots.schedule?.records || [])}));
  }
}
