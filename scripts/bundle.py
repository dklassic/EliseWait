"""Assemble static metadata and a versioned offline manifest. Requires Python 3.11+."""
from collections import Counter, defaultdict
from datetime import date
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tomllib
from urllib.parse import parse_qs, urlsplit

from bulky_updates import SOURCES as BULKY_FEEDS, merge_channels
from cleanbus_routes import route_pages
from tainan_stop_pages import tainan_stop_pages
from bundle_validation import bilingual_text, https_link, validate_calendar
from source_records import source_records, taiwan_date
from compile_item_catalog import compile_catalog
from municipal_item_catalog import load
from street_shapes import bundle_shapes
from ministry_stop_cards import attach_cards, load_card_edition
from ministry_route_weekdays import attach_weekdays, load_weekday_tables, material_source_counts
from ministry_repeated_weekdays import load_certified_tables
from new_taipei_routes import apply_route_review

stage = Path(sys.argv[1])


def read(path):
    with Path(path).open("rb") as handle:
        return tomllib.load(handle)


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, default=str, separators=(",", ":")))


def route_weekdays(snapshot):
    """Summarize complete per-stop flags. A stream in the union means at least one stop serves it."""
    streams = ("garbage", "food", "recycling")
    rows = snapshot["records"]
    if not rows:
        return None

    def week():
        return [set() for _ in range(7)]

    def serialize(days):
        return [[stream for stream in streams if stream in day] for day in days]

    # Positive service can be reported from a single stop. Absence requires complete flags.
    known = [stream for stream in streams if all(stream in (r.get("days") or {}) for r in rows)]
    reported = [stream for stream in streams if any(stream in (r.get("days") or {}) for r in rows)]
    if not reported and not any(r.get("service_days") for r in rows):
        return None
    # Unassigned stops make each district’s published coverage incomplete.
    all_districts_known = all(row.get("district") for row in rows)
    municipality = week()
    districts = defaultdict(week)
    for row in rows:
        # An absent stream means unknown. An explicitly empty list means no scheduled visits.
        flags = row.get("days") or {}
        district = districts[row["district"]] if all_districts_known else None
        for stream, weekdays in flags.items():
            if not isinstance(weekdays, list):
                raise ValueError(f"Expected weekday list on stop {row['id']}")
            for day in weekdays:
                if type(day) is not int or not 1 <= day <= 7:
                    raise ValueError(f"Invalid ISO weekday on stop {row['id']}")
                municipality[day - 1].add(stream)
                if district is not None:
                    district[day - 1].add(stream)
    return {"source_url": snapshot["catalog"], **({"known_streams": known, "reported_streams": reported} if len(known) < len(streams) else {}),
            "weekdays": serialize(municipality),
            "districts": {name: serialize(days) for name, days in sorted(districts.items())}}


def validate_item_guidance(record, path):
    if not bilingual_text(record.get("guidance")) or not https_link(record.get("source_url")):
        raise ValueError(f"Item guidance needs bilingual instructions and a source in {path}")
    if "action_url" in record or "action_label" in record:
        target = record.get("action_url", "")
        phone = isinstance(target, str) and re.fullmatch(r"tel:\+[0-9]+(?:;ext=[0-9]+)?", target)
        if not (https_link(target) or phone) or not bilingual_text(record.get("action_label")):
            raise ValueError(f"Invalid item guidance action in {path}")
    if "separate_service" in record and (type(record["separate_service"]) is not bool
            or (record["separate_service"] and not record.get("action_url"))):
        raise ValueError(f"A separate service needs a direct action in {path}")


def bundle_bulky_services(area_ids, sorting_guides):
    output = stage / "data/bulky"
    output.mkdir()
    available = []
    types_path = Path("data/bulky-types.toml")
    catalog = read(types_path)
    date.fromisoformat(str(catalog["reviewed"]))
    types = {}
    dictionary_ids = {read(p)["id"] for p in Path("data/items").glob("*.toml")}
    item_to_type_by_area = {}
    for item in catalog["type"]:
        key = item["id"]
        if not re.fullmatch(r"[a-z][a-z0-9-]*", key) or key in types or not bilingual_text(item.get("name")):
            raise ValueError(f"Invalid or duplicate bulky item type {key!r} in {types_path}")
        if any(field in item for field in ("guidance", "source_url", "action_url", "action_label", "separate_service")):
            validate_item_guidance(item, types_path)
        linked_items = item.get("dictionary_items", [])
        if not isinstance(linked_items, list):
            raise ValueError(f"Invalid dictionary item list in {types_path}")
        if not all(isinstance(item_id, str) and item_id in dictionary_ids for item_id in linked_items):
            raise ValueError(f"Unknown dictionary item in bulky type {key!r}")
        types[key] = item
    for path in sorted(Path("data/bulky").glob("*.toml")):
        service = read(path)
        area = service["area"]
        if area != path.stem or area not in area_ids:
            raise ValueError(f"Unexpected service area in {path}")
        date.fromisoformat(str(service["reviewed"]))
        if not service["sources"] or not all(https_link(s) for s in service["sources"]):
            raise ValueError(f"Invalid municipal sources in {path}")
        for key in ("prepare", "pickup", "eligibility"):
            if (key != "eligibility" or key in service) and not bilingual_text(service.get(key)):
                raise ValueError(f"Missing bilingual {key} in {path}")
        if not service["channel"]:
            raise ValueError(f"Missing contact channels in {path}")
        if area in BULKY_FEEDS:
            snapshot = json.loads((Path("data/service-updates") / (area + "-bulky.json")).read_text())
            service["channel"] = merge_channels(service, snapshot)
        districts = {c["district"] for c in service["channel"] if c.get("district")}
        for choice in sorting_guides[area]:
            if "action_district" in choice and choice["action_district"] not in districts:
                raise ValueError(f"Unknown booking district for sorting choice {choice['id']!r} in {area}")
        rules = service.get("item_rule", [])
        scopes = set()
        for rule in rules:
            key, district = rule["type"], rule.get("district")
            if key not in types or (district is not None and district not in districts) or (key, district) in scopes:
                raise ValueError(f"Invalid or duplicate bulky item scope {(key, district)!r} in {path}")
            validate_item_guidance(rule, path)
            scopes.add((key, district))
        local_types = {key for key, district in scopes}
        service["item_types"] = [item for key, item in types.items() if "guidance" in item or key in local_types]
        handoffs = {}
        for item in service["item_types"]:
            for item_id in item.get("dictionary_items", []):
                if item_id in handoffs:
                    raise ValueError(f"Duplicate bulky handoff for {item_id!r} in {area}")
                handoffs[item_id] = item["id"]
        item_to_type_by_area[area] = handoffs
        service["item_types_reviewed"] = catalog["reviewed"]
        for channel in service["channel"]:
            kind, target = channel["kind"], channel["target"]
            if kind == "phone":
                valid_target = re.fullmatch(r"tel:\+?[0-9][0-9()-]{2,20}(?:;ext=[0-9]+)?", target)
                if "phone_display" in channel:
                    dial = target.removeprefix("tel:")
                    domestic = "0" + dial[4:] if dial.startswith("+886") else dial
                    digits = re.sub(r"\D", "", channel["phone_display"])
                    if digits not in (re.sub(r"\D", "", dial), re.sub(r"\D", "", domestic)):
                        raise ValueError(f"Displayed phone number differs from {target} in {path}")
            else:
                valid_target = kind in ("online", "directory", "in_person") and https_link(target)
            excluded = channel.get("exclude_districts", [])
            if (not valid_target or not all(bilingual_text(channel.get(k)) for k in ("label", "detail"))
                    or not isinstance(excluded, list) or not set(excluded).issubset(districts)
                    or (channel.get("district") and not channel.get("district_en"))
                    or ("source_url" in channel and not https_link(channel["source_url"]))):
                raise ValueError(f"Invalid {kind} channel {target!r} in {path}")
        write(output / (area + ".json"), service)
        available.append(area)
    return available, item_to_type_by_area


sources = read("data/sources.toml")
live = {}
for source in sources["source"]:
    policy = sources["access"][source["access"]]
    browser = source.get("browser_live")
    if policy["automated"] == "permitted" and browser:
        live[source["id"]] = {
            **browser, "url": source["resources"][browser["resource"]],
            "adapter": source["adapter"], "catalog": source["catalog"], "hosts": policy["hosts"],
        }
rules = [read(path) for path in sorted(Path("data/rules").glob("*.toml"))]
calendars = []
for path in sorted(Path("data/calendars").glob("*.toml")):
    calendar = read(path)
    if calendar.get("area") != path.stem:
        raise ValueError(f"Calendar area must match its filename: {path}")
    calendars.append(calendar)
area_registry = read("data/areas.toml")
areas = area_registry["area"]
sorting_help = area_registry["sorting_help"]
if not re.fullmatch(r"0[0-9]{2,3}(?:-[0-9]+)+", sorting_help["phone"]) or not https_link(sorting_help["source_url"]):
    raise ValueError("Invalid national recycling helpline")
area_ids = {entry["id"] for entry in areas}
contact_snapshot = load(Path("data/service-updates/national-cleaning-contacts.json"))
# These are district office base numbers independently matched against the
# ministry's general cleaning-team directory. Booking-only extensions are omitted.
cleaning_teams = defaultdict(lambda: defaultdict(list))
for entry in contact_snapshot["confirmed"]:
    area, district, phone = entry.split("/")
    if area not in area_ids or not district or not re.fullmatch(r"0[0-9]{8,9}", phone):
        raise ValueError(f"Invalid confirmed district cleaning-team contact: {entry}")
    cleaning_teams[area][district].append(phone)
snapshot_dir = Path("data/snapshots")
catalog = json.loads((snapshot_dir / "catalog.json").read_text())
snapshot_ids = {s["id"] for s in catalog["sources"]}
output = stage / "data/snapshots"
output.mkdir()
shutil.copy2(snapshot_dir / "catalog.json", output)
route_directory = json.loads(Path("data/collection-route-directory.json").read_text())
directory_source = next(s for s in sources["source"] if s["id"] == "national-route-directory")
if set(route_directory["areas"]) != area_ids or route_directory["source"] != directory_source["catalog"]:
    raise ValueError("National route directory and source registry differ")
card_edition = load_card_edition(Path("data"), route_directory)
repeated_weekdays = load_certified_tables(Path("data"), card_edition["routes"])
directory_ids = set()
for area in areas:
    rows = route_directory["areas"][area["id"]]
    for district, method, code, name, dbid in rows:
        if not district or not method or not code or not re.fullmatch(r"[0-9]+", dbid) or dbid in directory_ids:
            raise ValueError(f"Invalid Ministry route directory entry {dbid}")
        directory_ids.add(dbid)
    area["ministry_route_entries"] = len(rows)

if len(directory_ids) != sum(page["entries"] for page in route_directory["pages"]):
    raise ValueError("Published route index count differs from its source pages")
if not set(card_edition["routes"]) <= directory_ids:
    raise ValueError("Stop card references a missing Ministry route")
for source in catalog["sources"]:
    path = source["path"]
    if path != source["id"] + ".json" or Path(path).name != path:
        raise ValueError(f"Invalid snapshot filename: {path}")
    shutil.copy2(snapshot_dir / path, output / path)

# A revoked or suspended source may still have a historical file in the checkout.
# Ship only catalogued snapshots and derive the interface flags from the shipped data.
def place_bounds(snapshot):
    # New Taipei surrounds Taipei. A single city-wide rectangle would fetch both
    # timetables even when every stop in the neighbouring city is kilometres away.
    by_district = {}
    for row in snapshot["records"]:
        lat, lon = row.get("lat"), row.get("lon")
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
            by_district.setdefault(row.get("district", ""), []).append((lat, lon))
    boxes = []
    for points in by_district.values():
        latitudes, longitudes = zip(*points)
        boxes.append([min(latitudes), min(longitudes), max(latitudes), max(longitudes)])
    return boxes


daily_routes = {}
nearby_bounds = {}
vehicle_map = area_registry["resident_vehicle_map"]
cleanbus = area_registry["cleanbus"]
cleanbus_review = json.loads(Path("data/vehicle-reviews/cleanbus-route-pages.json").read_text())
if (not all(https_link(cleanbus[key]) for key in ("map_url", "android_url", "ios_url")) or
        not (set(cleanbus["map_districts"]) | {r["area"] for r in cleanbus["app_regions"]}) <= area_ids):
    raise ValueError("Invalid 清運e點通 service")
if (not https_link(vehicle_map["url"]) or not set(vehicle_map["districts"]) <= area_ids
        or not vehicle_map["name"].strip()):
    raise ValueError("Invalid resident vehicle map")
for area in areas:
    districts = {entry["name"] for entry in next(cal for cal in calendars if cal["area"] == area["id"]).get("district", [])}
    mapped_towns = vehicle_map["districts"].get(area["id"], [])
    if len(set(mapped_towns)) != len(mapped_towns) or not set(mapped_towns) <= districts:
        raise ValueError(f"Unrecognized or duplicate vehicle-map district in {area['id']}")
    web_regions = cleanbus["map_districts"].get(area["id"], [])
    app_regions = [r for r in cleanbus["app_regions"] if r["area"] == area["id"]]
    regions = web_regions + [r["region"] for r in app_regions]
    if (len(regions) != len(set(regions)) or not set(web_regions) <= districts or
            any(r["region"] not in districts | {area["name_zh"]} or not r["stores"] or
                not set(r["stores"]) <= {"android", "ios"} for r in app_regions)):
        raise ValueError(f"Invalid 清運e點通 coverage in {area['id']}")
    for operator in area.get("operator_services", []):
        if (not operator["districts"] or not set(operator["districts"]) <= districts or
                not https_link(operator["url"]) or not operator["en"].strip() or not operator["zh"].strip()):
            raise ValueError(f"Invalid pickup operator in {area['id']}")
    if area.get("arrivals_source"):
        feed = live.get(area["arrivals_source"])
        if feed is None:
            area.pop("arrivals_source")
            area.pop("arrival_routes", None)
            area.pop("arrival_streams", None)
            area.pop("city_estimate_review", None)
        else:
            routes = area.get("arrival_routes", [])
            streams = area.get("arrival_streams", {})
            if (feed["adapter"] != "kaohsiung_estimates" or not routes or set(routes) != set(streams) or
                    any(not values or not set(values) <= {"garbage", "recycling"} for values in streams.values())):
                raise ValueError(f"Invalid stop estimate feed, pilot routes or collection types for {area['id']}")
    for feature in ("schedule", "bins", "facilities", "clothing_bins"):
        key = feature + "_source"
        if key in area and area[key] not in snapshot_ids:
            del area[key]
            area[feature] = False
    if area.get("live_source") not in live:
        area["live"] = False
    if area.get("route_relay") and (not area.get("schedule") or (area.get("live_source") or area.get("fallback_live_source")) not in live):
        area.pop("route_relay")
    if area.get("facilities_source"):
        facility_id = area["facilities_source"]
        nearby_bounds[facility_id] = place_bounds(json.loads((output / (facility_id + ".json")).read_text()))
    if area.get("schedule") and area.get("schedule_source"):
        snapshot = json.loads((output / (area["schedule_source"] + ".json")).read_text())
        # Join only an exact Ministry timetable link within this jurisdiction.
        # Printed codes can be reused for different published timetables.
        linked_sources = {r["source_url"] for r in snapshot["records"]
                          if r.get("source_url") and r.get("time_basis") != "superseded"}
        matches = {}
        for link in linked_sources:
            page = urlsplit(link)
            params = parse_qs(page.query)
            if (page.scheme == "https" and page.netloc == "hwms.moenv.gov.tw" and
                    page.path == "/dispPageBox/route/routeCP.aspx" and params.get("ddsPageID") == ["LINEINFO"]
                    and len(params.get("dbid", [])) == 1):
                matches.setdefault(params["dbid"][0], []).append(link)
        for row in route_directory["areas"][area["id"]]:
            dbid = row[4]
            if dbid in matches:
                row.append(sorted(matches[dbid]))
        if "street_shapes" in snapshot or "street_shape_schedule_sha256" in snapshot:
            raise ValueError("Street route references must come from reviewed shape publications")
        entries = route_directory["areas"][area["id"]]
        weekday_tables = load_weekday_tables(Path("data"), area["id"])
        attach_cards(area, entries, snapshot["records"], card_edition["routes"], weekday_tables)
        material_tables = {dbid:table for dbid,table in repeated_weekdays.items()
                           if dbid not in weekday_tables or table["checked"] > weekday_tables[dbid]["checked"]}
        attach_weekdays(entries, weekday_tables | material_tables, snapshot["records"])
        area["ministry_material_sources"] = material_source_counts(entries, weekday_tables, material_tables)
        if pages := route_pages(cleanbus_review, area["id"], snapshot["records"]):
            area["cleanbus_routes"] = pages
        for service in area.get("official_status_routes", []):
            if area["id"] in ("kinmen", "lienchiang", "yunlin"):
                if service["url"] != vehicle_map["url"] or not any(
                        service["url"] == operator["url"] and service["district"] in operator["districts"]
                        for operator in area.get("operator_services", [])):
                    raise ValueError("Unknown resident map or township")
                date.fromisoformat(service["reviewed"])
                service["visits"] = []
                route_days = service.get("weekdays")
                if area["id"] == "lienchiang" and (route_days != [1, 2, 3, 4, 5]
                        or service["district"] != "南竿鄉" or service["picker_label"] != f'垃圾車({service["label"]})'):
                    raise ValueError("Unknown Nangan weekday garbage route menu")
                if area["id"] == "kinmen" and route_days is not None:
                    raise ValueError("Kinmen service days must be checked for each visit")
                for visit in service.pop("reviewed_stops"):
                    found = [r for r in snapshot["records"] if r["route_id"] == service["route"]
                             and r["addr"] == visit["addr"] and r["time"] == visit["time"]]
                    operator_days = route_days or visit.get("weekdays")
                    schedule_days = found[0].get("days", {}).get("garbage", []) if len(found) == 1 else []
                    if (len(found) != 1 or found[0]["id"] != visit["id"] or found[0]["sequence"] != visit["sequence"]
                            or found[0]["district"] != service["district"] or found[0]["route"] != service.get("schedule_label", service["label"])
                            or found[0]["source_url"] != service["source_url"]
                            or not operator_days or not set(operator_days) <= set(schedule_days)
                            or (route_days is None and operator_days != schedule_days)
                            or visit["id"] in service["visits"]):
                        raise ValueError("Operator timetable differs from the Ministry visit")
                    service["visits"].append(visit["id"])
                if not service["visits"]:
                    raise ValueError("Route picker is missing its stops")
                continue
            if area["id"] == "yilan":
                if area["tracker_url"] != "https://clean.ilepb.gov.tw/garbageMap/":
                    raise ValueError("Invalid Yilan public route picker")
                service["url"] = area["tracker_url"]
                date.fromisoformat(service["reviewed"])
                visits = service.pop("reviewed_visits")
                reviewed = [r["id"] for r in snapshot["records"] if r["id"] in visits
                            and r.get("district") == service["district"] and r["route_id"] == service["route"]
                            and r["route"] == service["label"] and r.get("days", {}).get("garbage") == r.get("service_days")
                            and r.get("service_days") and not r.get("note") and service["source_url"] in (
                                r.get("source_url"), r.get("days_correction", {}).get("garbage", {}).get("source_url"))]
                if not visits or len(visits) != len(set(visits)) or set(visits) != set(reviewed):
                    raise ValueError("Yilan public route picker differs from its reviewed visits")
                service["visits"] = reviewed
                continue
            link = urlsplit(service["url"])
            route_path, _, query = link.fragment.partition("?")
            params = parse_qs(query)
            if (area["id"] != "keelung" or link.scheme != "https" or link.netloc != "green-cycle.klcg.gov.tw"
                    or link.path != "/" or link.query or route_path != "/routesScheduleStopsList"
                    or set(params) != {"routeName", "routeId"} or params["routeName"] != [service["label"]]
                    or len(params["routeId"]) != 1 or not re.fullmatch(r"[a-f0-9]{24}", params["routeId"][0])):
                raise ValueError("Invalid Keelung public route status page")
            approved = service.pop("reviewed_visits", None)
            if approved is not None:
                date.fromisoformat(service["reviewed"])
                if (not approved or len(set(approved)) != len(approved)
                        or not re.fullmatch(r"[a-f0-9]{64}", service.pop("city_timetable_sha256", ""))):
                    raise ValueError("Invalid Keelung stop or city timetable evidence")
                approved = set(approved)
            service["visits"] = [r["id"] for r in snapshot["records"] if r.get("route_id") == service["route"]
                                 and (approved is None or r["id"] in approved)
                                 and r.get("route") == service["label"] and r.get("days", {}).get("garbage")
                                 and r.get("days_correction", {}).get("garbage", {}).get("source_url") == service["source_url"]]
            if not service["visits"]:
                raise ValueError("Keelung status page has no matching verified visits")
        if review := area.pop("chiayi_street_review", None):
            run = json.loads((Path("data/vehicle-reviews") / (review + ".json")).read_text())
            stops = {row["id"]: row for row in snapshot["records"]}
            for site in run["stops"]:
                row = stops.get(site["id"], {})
                if (row.get("route_id") != run["route_id"] or row["route"] != run["route_label"]
                        or row["source_url"] != run["source_url"] or any(row[k] != site[k] for k in ("addr", "time", "sequence"))
                        or not set(run["weekdays"]) <= set(row["days"]["garbage"])
                        or ("point" in site and (site["point"] != [row["lat"], row["lon"]]
                            or row.get("point_basis") != "road_intersection" or row.get("point_source_url") != run["sources"][0]))):
                    raise ValueError("Chiayi street observation review differs from the released Friday visit")
            # The Ministry assignment is on the timetable page and can change independently of the printed stops.
            if snapshot["resources"].get(run["route_id"], {}).get("sha256") == run["schedule_resource_sha256"]:
                area["chiayi_street_trip"] = run
        status = area.get("official_stop_status")
        if status and area["id"] == "tainan":
            routes = status.pop("additional_routes", [])
            stops = tainan_stop_pages(status, snapshot["records"])
            for route in routes:
                stops.extend(tainan_stop_pages({**status, **route}, snapshot["records"]))
            if len({stop["id"] for stop in stops}) != len(stops):
                raise ValueError("Conflicting Tainan stop reviews")
            status["stops"] = stops
        elif status:
            stops = {row["id"]: row for row in snapshot["records"]}
            verified = []
            for ref in status["stops"]:
                if (area["id"] != "hsinchu-city" or not re.fullmatch(
                        r"https://7966\.hccg\.gov\.tw/WEB/cleanPoint\.html\?lat=24\.\d+&lon=12[01]\.\d+&key=\d+_\d+_\d+", ref["url"])
                        or not ref["url"].endswith("_" + str(ref["sequence"]))):
                    raise ValueError("Invalid Hsinchu municipal stop card")
                row = stops.get(ref["id"], {})
                if row.get("timetable_source_url") == status["source_url"] and all(
                        row.get(k) == value for k, value in ref.items() if k != "url"):
                    verified.append(ref)
            status["stops"] = verified
        if pickers := area.get("official_stop_pickers"):
            stops = {row["id"]: row for row in snapshot["records"]}
            seen_picker_visits = set()
            for picker in pickers:
                visits, weekdays = picker["visits"], picker["weekdays"]
                if (area["id"] != "taoyuan" or picker["stream"] != "garbage"
                        or date.fromisoformat(picker["reviewed"]) > date.fromisoformat(picker["review_through"])
                        or not weekdays or weekdays != sorted(set(weekdays)) or any(d not in range(1, 8) for d in weekdays)
                        or not visits or len(set(visits)) != len(visits) or seen_picker_visits.intersection(visits)
                        or any(vid not in stops or stops[vid]["route_id"] != picker["route"]
                               or stops[vid]["route"] != picker["route_label"] or stops[vid]["district"] != picker["district"]
                               or stops[vid].get("point_basis") != "operator_stop" or stops[vid].get("point_source_url") != area["tracker_url"]
                               or not set(weekdays) <= set(stops[vid]["days"]["garbage"]) for vid in visits)):
                    raise ValueError("Native live picker differs from its reviewed municipal visits")
                seen_picker_visits.update(visits)
        if review_name := area.pop("city_estimate_review", None):
            if review_name != area["id"] or "arrivals_source" not in area:
                raise ValueError(f"Invalid city estimate review for {area['id']}")
            review = json.loads((Path("data/stop-estimate-reviews") / (review_name + ".json")).read_text())
            stops = {row["id"]: row for row in snapshot["records"]}
            visit_fields = ("district", "responsibility", "run", "village", "addr", "time", "end_time")
            keys = {row["id"]: tuple(row.get(k) for k in visit_fields) for row in stops.values()}
            key_counts = Counter(keys.values())
            seen = set()
            for scope in review["scopes"]:
                reviewed_day = date.fromisoformat(scope.get("capture", review)["date"]).isoweekday() % 7
                ids, stream = scope["visits"], scope["stream"]
                if (not ids or not scope["plate"] or scope["weekday"] != reviewed_day or
                        stream not in {"garbage", "recycling"} or scope["route"] in area.get("arrival_routes", []) or
                        len(ids) != len(set(ids)) or any((visit, stream) in seen or visit not in stops or
                        key_counts[keys[visit]] != 1 or stops[visit]["route_id"] != scope["route"] or "-".join(stops[visit].get(k, "") for k in
                        ("district", "responsibility", "run")) != scope["source_route"] or reviewed_day not in
                        stops[visit].get("days", {}).get(stream, []) for visit in ids) or
                        not scope["anchors"] or any(a["stop"] not in ids for a in scope["anchors"])):
                    raise ValueError(f"Invalid city estimate visits on {scope['route']}")
                seen.update((visit, stream) for visit in ids)
            area["city_estimate_scopes"] = [{key: scope[key] for key in ("route", "source_route", "stream", "plate", "weekday", "visits")}
                                            | {"reviewed_on": scope.get("capture", review)["date"]} for scope in review["scopes"]]
        if area["id"] == "new-taipei" and area.get("route_relay"):
            review = json.loads(Path("data/vehicle-reviews/new-taipei-routes.json").read_text())
            apply_route_review(area["route_relay"], snapshot["records"], review)
        enabled_routes = set(area.get("arrival_routes", [])) | set(area.get("route_relay", {}).get("routes", []))
        if enabled_routes - {row["route_id"] for row in snapshot["records"]}:
            raise ValueError(f"Unknown tracking route in {area['id']}")
        nearby_bounds[area["schedule_source"]] = place_bounds(snapshot)
        if area.get("schedule_partial"):
            area["mapped_schedule_districts"] = sorted({row["district"] for row in snapshot["records"]
                                                       if row.get("district") and row.get("lat") is not None and row.get("lon") is not None})
            # Selected published routes cannot establish a district's service on other routes.
            found = {row["district"] for row in snapshot["records"] if row.get("district")}
            if found != set(area.get("schedule_districts", [])):
                raise ValueError(f"Reviewed route coverage mismatch for {area['id']}")
            continue
        summary = route_weekdays(snapshot)
        if summary is not None:
            if area.get("schedule_districts"):
                if set(summary["districts"]) - set(area["schedule_districts"]):
                    raise ValueError(f"Unexpected district in {area['schedule_source']}")
                # A district import can refine that district's calendar only.
                summary.pop("weekdays", None)
            directory = Path("data/bulky") / (area["id"] + ".toml")
            if directory.exists():
                summary["district_names"] = {
                    entry["district"]: entry["district_en"] for entry in read(directory)["channel"]
                    if entry.get("district") in summary["districts"] and entry.get("district_en")
                }
            daily_routes[area["id"]] = summary

for calendar in calendars:
    validate_calendar(calendar, area_ids)

bundle_shapes(Path("data/street-shapes"), output, areas)

# The Worker consults this small release asset before requesting a municipal fleet.
for area_id, entries in route_directory["areas"].items():
    write(output / ("ministry-routes-" + area_id + ".json"), entries)

new_taipei = next(area for area in areas if area["id"] == "new-taipei")
config = new_taipei.get("route_relay", {})
source_id = new_taipei.get("live_source") or new_taipei.get("fallback_live_source")
feed = live.get(source_id)
relay = {}
if feed:
    source = next(source for source in sources["source"] if source["id"] == source_id)
    if (feed["adapter"] != "new_taipei_positions" or source["reuse"] != "ogdl_v1"
            or feed["url"] != "https://data.ntpc.gov.tw/api/datasets/28ab4122-60e1-4065-98e5-abccb69aaca6/csv/file"
            or feed.get("min_interval_seconds", 0) < 300):
        raise ValueError("Invalid New Taipei municipal fleet source")
    relay = {"source": source_id, "url": feed["url"], "routes": []}
    if config.get("status") in ("test_origin_only", "verified"):
        if (config.get("min_interval_seconds", 0) < 300
                or any(not re.fullmatch(r"[0-9]{6}", route) for route in config["routes"])
                or (config["status"] == "verified" and not https_link(config.get("verified_origin", "")))):
            raise ValueError("Invalid New Taipei route relay configuration")
        relay.update(config)
    if new_taipei.get("live") and feed["status"] in ("test_origin_only", "verified"):
        relay["fleet_map"] = {"status":feed["status"], "verified_origin":feed.get("verified_origin", "")}
        feed["url"] = "/api/trucks/new-taipei/fleet"
write(stage / "data/new-taipei-relay.json", relay)

chiayi = next(area for area in areas if area["id"] == "chiayi-city")
source_id = "chiayi-city-truck-positions"
feed = live.get(source_id)
relay = {}
if chiayi.get("live_source") == source_id and feed and feed["status"] in ("test_origin_only", "verified"):
    if (feed["adapter"] != "chiayi_city_positions" or feed.get("min_interval_seconds", 0) < 300 or
            feed["url"] != "https://cleaner.web.cycepb.gov.tw/Car.ashx?SAVE=Y"):
        raise ValueError("Invalid Chiayi City fleet relay configuration")
    relay = {"source": source_id, "url": feed["url"], "status": feed["status"],
             "verified_origin": feed.get("verified_origin", "")}
    feed["url"] = "/api/trucks/chiayi-city"
write(stage / "data/chiayi-city-relay.json", relay)

repository = os.getenv("GITHUB_REPOSITORY", "")
if repository and not all(part.replace("-", "").replace("_", "").replace(".", "").isalnum()
                          for part in repository.split("/")):
    raise SystemExit("Invalid GITHUB_REPOSITORY")
head = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True).strip()
dirty = bool(subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=normal"]))
national_guide = read("data/national-sorting.toml")
def public_choices(guide):
    # Compiled bindings carry item membership, including overrides and exceptions.
    return [{key: value for key, value in choice.items() if key not in ("listed_items", "items", "catalog_group")}
            for choice in guide["choice"]]


guide_files = {p.stem: read(p) for p in sorted(Path("data/sorting-guides").glob("*.toml"))}
sorting_guides = {area: public_choices(guide) for area, guide in guide_files.items()}
bulky_areas, bulky_item_types = bundle_bulky_services(area_ids, sorting_guides)
checks_path = snapshot_dir / "checks.json"
checks = json.loads(checks_path.read_text()) if checks_path.exists() else {}
records = source_records(Path("data"), catalog, checks)
for source in sources["source"]:
    records[source["catalog"]].setdefault("publisher", source["publisher"])
ntpc_area = next(area for area in areas if area["id"] == "new-taipei")
search_path = stage / "data/search.json"
index, overlays, history, changes, groups = compile_catalog(Path("."), areas)
shared = index["items"]
item_source = records[ntpc_area["guide_url"]]
photo_state = json.loads(Path("data/weekly/new-taipei-recycling-photos.json").read_text())
item_source["app_updated"] = max(item_source["app_updated"], date.fromisoformat(overlays[0]["reviewed"]))
item_source["app_checked"] = max(item_source["app_checked"], item_source["app_updated"],
                                 taiwan_date(photo_state["catalog_last_ok"]) if photo_state.get("catalog_last_ok") else date.min)
item_source["license"] = sources["reuse"]["new_taipei_editorial"]["license"]
item_source["license_url"] = sources["reuse"]["new_taipei_editorial"]["terms"]
# Municipal rules and old bookmarks can still reference a publisher group.
# Validate those records alongside the physical items before publishing the search index.
catalog_index = stage / "data/catalog-index.json"
write(catalog_index, index)
cargo = ["cargo", "run", "--quiet", "--locked", "-p", "trash-data", "--"]
bindings_path = stage / "data/guide-bindings.json"
subprocess.run([*cargo, "validate-shared-index", catalog_index, bindings_path], check=True)
catalog_paths = []
for overlay in overlays:
    path = stage / "data" / (overlay["area"] + "-items.json")
    write(path, overlay)
    catalog_paths.append(path)
subprocess.run([*cargo, "validate-city-items", catalog_index, *catalog_paths], check=True)
catalog_index.unlink()
listed = [item for item in shared if item["id"] not in groups]
item_variants = read("data/item-variants.toml")["variants"]
individual_ids = {item["id"] for item in listed}
for item, variants in item_variants.items():
    # Choices open a concrete item directly. A target can never lead back
    # through another type chooser or through a publisher's group heading.
    if (item not in individual_ids or not variants or len(variants) != len(set(variants))
            or not set(variants) <= individual_ids or set(variants).intersection(item_variants)):
        raise ValueError(f"Invalid individual item variants for {item}")
write(search_path, {**index, "items": listed})
index_hash = hashlib.sha256(search_path.read_bytes()).hexdigest()
bindings = load(bindings_path)
# Locate item-specific evidence without downloading every city catalog on item lookup.
named_areas = defaultdict(list)
photo_areas = defaultdict(list)
for overlay in overlays:
    area = overlay["area"]
    for item in sorted({row["item"] for row in overlay["evidence"] if row.get("photos")}):
        photo_areas[item].append(area)
    named = {row["item"] for row in overlay["evidence"]}
    named.update(row["item"] for file in rules if file["area"] == area for row in file["rule"])
    for binding in bindings["items"][area]:
        if not binding["choice"].startswith("national-"):
            named.update(binding.get("listed", []))
    for item in sorted(named):
        named_areas[item].append(area)
write(stage / "data/guide.json", {
    "named_item_areas": named_areas,
    "item_photo_areas": photo_areas,
    "areas": areas,
    "item_redirects": history["redirects"],
    "item_members": groups,
    "item_variants": item_variants,
    "source_groups": [item for item in shared if item["id"] in groups],
    "authored_item_ids": sorted(p.stem for p in Path("data/items").glob("*.toml")),
    "source_records": records,
    "sorting_help": sorting_help,
    "cleaning_teams": cleaning_teams,
    "clothing_bins": area_registry["clothing_bins"],
    "resident_vehicle_map": area_registry["resident_vehicle_map"],
    "ministry_route_directory": {"source": route_directory["source"], "published": route_directory["published"],
                                "terms": sources["reuse"][directory_source["reuse"]]["terms"], "stop_cards_reviewed": card_edition["reviewed"]},
    "cleanbus": cleanbus,
    "tags": read("data/item-tags.toml")["tags"],
    "sorting_guides": sorting_guides,
    "national_verdicts_from": national_guide["verdicts_from"],
    "guide_dates": {area: {k: guide[k] for k in ("reviewed", "verdicts_from")} for area, guide in guide_files.items()},
    "national_choices": public_choices(national_guide),
    "guide_bindings": bindings["items"],
    "tag_bindings": bindings["tags"],
    "rules": {entry["area"]: entry for entry in rules},
    "calendars": {entry["area"]: entry for entry in calendars},
    "daily_routes": daily_routes,
    "nearby_bounds": nearby_bounds,
    "bulky_areas": bulky_areas, "bulky_item_types": bulky_item_types,
    "live": live, "repository": repository,
    "revision": head + ("+local" if dirty else ""), "index_sha256": index_hash,
})
(stage / "data/guide-bindings.json").unlink()
subprocess.run(["node", "scripts/build-truck-coverage.mjs", str(stage)], check=True)
if "--check-data" in sys.argv[2:]:
    if "--shared-report-dir" in sys.argv[2:]:
        output = Path(sys.argv[sys.argv.index("--shared-report-dir") + 1])
        # Keep the proposed identity history outside the public bundle. The
        # weekly runner publishes it only after the local-rule audit succeeds.
        subprocess.run(["node", "scripts/audit-catalog-rules.mjs", stage, output / "shared-rules.json"], check=True)
        audit = load(output / "shared-rules.json")
        counts = Counter()
        for result in audit["areas"].values():
            counts.update(result["counts"])
        write(output / "shared-identities.json", history)
        write(output / "shared-items.json", {
            "total": len(shared), "sources": len(overlays), "changes": changes, "local_evidence": counts,
            "taiwanese": sum(bool(item.get("taiwanese")) for item in shared),
            "hakka": sum(bool(item.get("hakka")) for item in shared),
        })
    sys.exit(0)
# Cache the dictionary and shell together. Geographic snapshots are cached on first use.
files = [p for p in sorted(stage.rglob("*")) if p.is_file() and
         "snapshots" not in p.parts and "media" not in p.relative_to(stage).parts and p.name not in ("sw.js", "location-boundaries.json")]
digest = hashlib.sha256()
for path in files + sorted((stage / "data/snapshots").glob("*.json")) + [stage / "location-boundaries.json", stage / "sw.js"]:
    digest.update(path.relative_to(stage).as_posix().encode())
    digest.update(path.read_bytes())
worker = stage / "sw.js"
worker.write_text(worker.read_text().replace('"BUILD_VERSION"', json.dumps(digest.hexdigest()[:16]))
                  .replace('["BUILD_FILES"]', json.dumps([p.relative_to(stage).as_posix() for p in files])))


# Replace the generated output only after all assets and the worker are complete.
# Concurrent local builds may compile in parallel and serialize this final rename.
with Path("target/guide-publish.lock").open("w") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    destination = Path("dist")
    previous = stage.parent / "previous"
    if destination.exists():
        destination.rename(previous)
    try:
        stage.rename(destination)
    except OSError:
        if previous.exists():
            previous.rename(destination)
        raise
