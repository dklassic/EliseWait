import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {districtNames} from "../crates/trash-web/static/location-districts.js";

// Use exactly the inputs that the web guide consumes from the validated release.
export async function sortingData(release, guide) {
  const fields = ["revision", "index_sha256", "areas", "rules", "national_choices", "national_verdicts_from",
    "guide_dates", "sorting_guides", "guide_bindings", "tag_bindings", "item_redirects",
    "item_variants", "item_members", "source_groups", "calendars", "daily_routes", "tags", "clothing_bins"];
  const sorting = Object.fromEntries(fields.map(key => [key, guide[key]]));
  const areaFields = ["id", "name_en", "name_zh", "tracker_url", "guide_url", "authority_url", "item_catalog", "clothing_bins_url"];
  sorting.district_names = districtNames;
  sorting.areas = guide.areas.map(area => Object.fromEntries(areaFields.map(key => [key, area[key]])));
  const catalogs = sorting.areas.filter(area => area.item_catalog).map(area => [area.id, area.item_catalog]);
  for (const [id, filename] of catalogs) {
    if (!/^[a-z-]+$/.test(id) || filename !== `data/${id}-items.json`) throw Error("Invalid municipal catalog path");
  }
  return {
    search: JSON.parse(await readFile(join(release, "data/search.json"), "utf8")),
    guide: sorting,
    catalogs: await Promise.all(catalogs.map(async ([, file]) =>
      JSON.parse(await readFile(join(release, file), "utf8")))),
  };
}

export async function stageSorting(release, output) {
  const guide = JSON.parse(await readFile(join(release, "data/guide.json"), "utf8"));
  const sorting = await sortingData(release, guide);
  await mkdir(join(output, "catalogs"), {recursive: true});
  await Promise.all([
    writeFile(join(output, "guide.json"), JSON.stringify(sorting.guide)),
    writeFile(join(output, "search.json"), JSON.stringify(sorting.search)),
    readFile(join(release, "location-boundaries.json")).then(data => writeFile(join(output, "boundaries.json"), data)),
    ...sorting.catalogs.map(data => writeFile(join(output, "catalogs", `${data.area}.json`), JSON.stringify(data))),
  ]);
}
