"""Join reviewed government publications to their uses in the offline guide."""
from collections import defaultdict
from datetime import date, datetime
import json
import tomllib
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo


def read_toml(path):
    with path.open("rb") as handle:
        return tomllib.load(handle)


def source_uses(data, catalog):
    """Actions such as tel: and municipal forms are only evidence when cited as such."""
    uses = defaultdict(lambda: {"areas": set(), "topics": set()})

    def add(url, area, topic):
        if url:
            uses[url]["areas"].add(area)
            uses[url]["topics"].add(topic)

    def citations(node, area, topic):
        if isinstance(node, list):
            for child in node:
                citations(child, area, topic)
        elif isinstance(node, dict):
            add(node.get("source_url"), area, topic)
            for url in node.get("sources", []):
                add(url, area, topic)
            for child in node.values():
                citations(child, area, topic)

    registry = read_toml(data / "areas.toml")
    citations(registry["sorting_help"], "national", "rules")
    citations(registry["clothing_bins"], "national", "directory")
    vehicle_map = registry["resident_vehicle_map"]
    for area_id in vehicle_map["districts"]:
        add(vehicle_map["url"], area_id, "directory")
    cleanbus = registry["cleanbus"]
    for route in json.loads((data / "vehicle-reviews/cleanbus-route-pages.json").read_text())["routes"]:
        add(route["url"], route["area"], "directory")
    for area_id in cleanbus["map_districts"]:
        add(cleanbus["map_url"], area_id, "directory")
        add(cleanbus["android_url"], area_id, "directory")
    for region in cleanbus["app_regions"]:
        for store in region["stores"]:
            add(cleanbus[store + "_url"], region["area"], "directory")
    areas = registry["area"]
    area_ids = {area["name_zh"]: area["id"] for area in areas}
    for area in areas:
        citations(area.get("assigned_trips", area.get("assigned_trip")), area["id"], "calendars")
        citations(area.get("chiayi_trip"), area["id"], "calendars")
        if stop_status := area.get("official_stop_status"):
            add(stop_status["source_url"], area["id"], "calendars")
            add(stop_status.get("license_url"), area["id"], "calendars")
        for service in area.get("official_status_routes", []):
            add(service.get("url", area["tracker_url"]), area["id"], "directory")
            add(service["source_url"], area["id"], "calendars")
        if review := area.get("chiayi_street_review"):
            citations(json.loads((data / "vehicle-reviews" / (review + ".json")).read_text()), area["id"], "calendars")
        for operator in area.get("operator_services", []):
            add(operator["url"], area["id"], "directory")
            add(operator.get("source_url"), area["id"], "directory")
        for key in ("evidence_url", "guide_url", "lookup_url", "tracker_url", "authority_url", "clothing_bins_url"):
            add(area.get(key), area["id"], "directory")
    for path in sorted((data / "street-shapes").glob("*.json")):
        shape = json.loads(path.read_text())
        add(shape["source_url"], shape["area"], "dataset")
    for path in sorted((data / "stop-locations").glob("*.json")):
        if path.stem not in area_ids.values():
            raise ValueError(f"Unknown municipality in stop-location index {path.name}")
        add(json.loads(path.read_text())["catalog"], path.stem, "dataset")
    for path in sorted((data / "stop-windows").glob("*.json")):
        for source in json.loads(path.read_text())["sources"].values():
            add(source["timetable"], path.stem, "calendars")
            add(source["dataset"], path.stem, "dataset")
    for directory in ("rules", "sorting-guides", "calendars", "stop-corrections", "bulky"):
        for path in sorted((data / directory).glob("*.toml")):
            citations(read_toml(path), path.stem, {"sorting-guides": "rules", "stop-corrections": "calendars"}.get(directory, directory))
    citations(read_toml(data / "national-sorting.toml"), "national", "rules")
    citations(read_toml(data / "bulky-types.toml"), "national", "bulky")
    published = {s["id"] for s in catalog["sources"]}
    for entry in read_toml(data / "sources.toml")["source"]:
        topic = entry.get("topic") or ("dataset" if entry.get("adapter") else "rules")
        area = area_ids.get(entry["area"], "national")
        add(entry["catalog"], area, topic)
        if entry.get("adapter") == "kaohsiung_district_schedules" and entry["id"] in published:
            local_stops = json.loads((data / "reviewed-stops/kaohsiung.json").read_text())
            for source in local_stops["sources"].values():
                add(source["url"], area, "calendars")
            for member in entry["resources"]:
                dataset, _ = member.split("-", 1)
                add(f"https://data.gov.tw/dataset/{dataset}", area, "calendars")
        if (entry["weekly"] == "manual" or entry.get("adapter") == "tainan_clothing_bins") and entry["id"] in published:
            snapshot = json.loads((data / "snapshots" / (entry["id"] + ".json")).read_text())
            for citation in snapshot["source_urls"]:
                add(citation["url"], area, topic)
        elif entry["weekly"] == "manual_snapshot" and entry["id"] in published:
            for page in entry["resources"].values():
                add(page, area, "calendars")
    return {url: {key: sorted(values) for key, values in record.items()}
            for url, record in sorted(uses.items())}


def civil_date(value):
    if type(value) is not date:
        raise ValueError(f"Expected a TOML date such as 2026-12-03, found {value!r}")
    return value


def taiwan_date(stamp):
    parsed = datetime.fromisoformat(stamp)
    if parsed.utcoffset() is None:
        raise ValueError(f"Missing time zone on snapshot timestamp {stamp}")
    return parsed.astimezone(ZoneInfo("Asia/Taipei")).date()


def source_records(data, catalog, checks):
    uses = source_uses(data, catalog)
    records = {}
    boundary = read_toml(data / "location/source.toml")
    rows = read_toml(data / "source-records.toml")["source"]
    reference_path = data / "weekly/reference-checks.json"
    reference_checks = json.loads(reference_path.read_text()) if reference_path.exists() else {}
    # Miaoli issues a new dataset identifier for each half-year.
    index = data / "stop-locations/miaoli.json"
    if index.exists():
        release = json.loads(index.read_bytes())
        checked = reference_checks["miaoli-address-register"]
        rows.append({"url": release["catalog"], "title": release["title"], "publisher": release["publisher"],
                     "license": "Open Government Data License, version 1.0", "license_url": release["license"],
                     "date_basis": "catalog", "weekly_reference": "miaoli-address-register",
                     "publisher_updated": date.fromisoformat(release["publisher_updated"]),
                     "publisher_published": date.fromisoformat(release["publisher_published"]),
                     "app_checked": date.fromisoformat(checked["checked"]), "app_updated": date.fromisoformat(checked["updated"])})
    for path in sorted((data / "service-updates").glob("*-bulky.json")):
        snapshot = json.loads(path.read_text())
        rows.append({"url": snapshot["source_url"], "title": snapshot["title"], "publisher": snapshot["publisher"],
                     "license": snapshot["license"], "license_url": snapshot["license_url"],
                     "app_updated": date.fromisoformat(snapshot["app_updated"]),
                     "app_checked": date.fromisoformat(snapshot["app_checked"])})
    rows.append({"url": boundary["catalog"], "weekly_reference": "township-geometry", **{
        key: boundary[key] for key in ("title", "publisher", "publisher_published", "publisher_updated",
                                       "date_basis", "app_updated", "app_checked", "layer", "license", "license_url")
    }})
    for row in rows:
        url = row["url"]
        if url in records or urlsplit(url).scheme != "https" or not urlsplit(url).hostname:
            raise ValueError(f"Invalid or duplicate verification record for {url}")
        updated, checked = (civil_date(row[k]) for k in ("app_updated", "app_checked"))
        published = civil_date(row["publisher_published"]) if "publisher_published" in row else None
        revised = civil_date(row["publisher_updated"]) if "publisher_updated" in row else None
        month = row.get("publisher_publication_month")
        if month is not None:
            if published or not isinstance(month, str):
                raise ValueError(f"Expected one publisher publication date or month for {url}")
            # The first day bounds the comparison; only the original month is displayed.
            published = date.fromisoformat(month + "-01")
            if published.isoformat()[:7] != month:
                raise ValueError(f"Invalid publication month for {url}")
        if updated > checked or (revised and revised > checked) or (published and published > (revised or checked)):
            raise ValueError(f"Inconsistent source dates for {url}")
        if row.get("date_basis", "publication") not in ("publication", "resource", "catalog"):
            raise ValueError(f"Unknown publisher date basis for {url}")
        if not row["title"].strip():
            raise ValueError(f"Missing source title for {url}")
        reference = row.pop("weekly_reference", None)
        if reference:
            # An explicit weekly reference can supply the national language tables
            # independently of the sources used for local guidance.
            uses.setdefault(url, {"areas": ["national"], "topics": ["dataset"]})
            if reference in reference_checks:
                verification = reference_checks[reference]
                last_check = date.fromisoformat(verification["checked"])
                last_change = date.fromisoformat(verification["updated"]) if "updated" in verification else None
                if last_change and last_change > last_check:
                    raise ValueError(f"Reference changed after its last successful check: {url}")
                row["publisher_date_checked"] = checked
                row["app_checked"] = max(checked, last_check)
                if last_change:
                    row["app_updated"] = max(updated, last_change)
        records[url] = {k: v for k, v in row.items() if k != "url"}
    missing = uses.keys() - records.keys()
    if missing:
        raise ValueError(f"Government sources missing verification records: {sorted(missing)}")
    # A contributor may retain historical evidence after replacing a link.
    records = {url: {**records[url], **usage} for url, usage in uses.items()}
    catalog_checks = data / "weekly/catalog.json"
    if catalog_checks.exists():
        for key, metadata in json.loads(catalog_checks.read_text()).items():
            record = records.get("https://data.gov.tw/dataset/" + key)
            if record and record.get("date_basis") == "catalog":
                # This GET verifies a catalogue edition; editorial guidance has its own review date.
                record["publisher_updated"] = date.fromisoformat(metadata["revised"])
                record["publisher_date_checked"] = date.fromisoformat(metadata["checked"])
    snapshots = defaultdict(list)
    for entry in catalog["sources"]:
        record = records[entry["catalog"]]
        imported = taiwan_date(entry["retrieved_at"])
        record.setdefault("publisher_date_checked", record["app_checked"])
        record["app_updated"] = max(record["app_updated"], imported)
        record["app_checked"] = max(record["app_checked"], imported,
                                    taiwan_date(checks.get(entry["id"], entry["retrieved_at"])))
        snapshots[entry["catalog"]].append(dict(area=entry["area"], snapshot=entry["path"], snapshot_imported=imported,
            count=entry["count"], release_year=entry["release_year"], license=entry["license"], license_url=entry["license_url"]))
    for address, editions in snapshots.items():
        if len(editions) == 1:
            records[address].update(editions[0])
        else:
            records[address]["snapshots"] = editions
    return records
