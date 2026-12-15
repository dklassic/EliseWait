import init, {CalendarIndex, LocationIndex} from "/pkg/trash_web.js";

try {
  await init();
  const read = async url => (await fetch(url)).json();
  const [guide, boundaries] = await Promise.all([read("/data/guide.json"), read("/location-boundaries.json")]);
  const calendar = new CalendarIndex(JSON.stringify(guide.calendars), JSON.stringify(guide.daily_routes));
  const index = new LocationIndex(JSON.stringify(boundaries));
  const comparable = value => JSON.stringify([
    value.status, value.streams, value.groups.map(group => [group.name?.en, group.name?.["zh-Hant-TW"]]),
    [value.note?.en, value.note?.["zh-Hant-TW"]], value.source,
    value.sources ?? [], Boolean(value.routeBased), value.events?.length ?? 0,
  ]);
  let vectors = 0;
  for (const {id} of guide.areas) {
    const cal = guide.calendars[id];
    const routes = guide.daily_routes[id];
    for (const district of ["", ...(cal?.district ?? []).map(row => row.name), ...Object.keys(routes?.districts ?? {}).slice(0, 2)]) {
      for (const date of ["2026-02-17", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2027-01-01"]) {
        // The browser shell uses the shared implementation. A separate module
        // instance retains the legacy JS entry point used by hosted reminders.
        const {dayPlan: reference} = await import("/collection-days.js?oracle=1");
        const expected = comparable(reference(cal, routes, district, date));
        const actual = comparable(JSON.parse(calendar.day(id, Boolean(routes), district, date)));
        if (expected !== actual) throw Error(`${id} ${district} ${date}\n${expected}\n${actual}`);
        vectors++;
      }
    }
  }
  const oracle = await import("/location-boundaries.js?oracle=1");
  for (const [lat, lon, accuracy] of [[25.044,121.517,5],[25.061,121.463,24],[23.487,120.452,50],[23.1,119.5,10],[0,0,0]]) {
    for (const manual of [true,false]) {
      const want = manual ? oracle.resolveHomePosition(boundaries,lat,lon) : oracle.resolvePosition(boundaries,lat,lon,accuracy);
      const got = JSON.parse(index.lookup(lat,lon,manual ? 0 : accuracy,manual));
      if (JSON.stringify(want) !== JSON.stringify(got)) throw Error(`Locality mismatch ${lat}, ${lon}`);
      vectors++;
    }
  }
  await fetch("/__result", {method:"POST", body:JSON.stringify({vectors})});
} catch (error) {
  await fetch("/__result", {method:"POST", body:JSON.stringify({error:String(error.stack ?? error)})});
}
