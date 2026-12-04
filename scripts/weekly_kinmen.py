"""Validate Kinmen's house-number register and apply exact matches to its existing visits."""
from collections import Counter, defaultdict
from datetime import datetime
from http.client import IncompleteRead
import json
import math
import re
import subprocess
import unicodedata
from urllib.parse import urlsplit

from weekly_csv import check_replacement, observed_at, quality_copy
from weekly_io import ROOT, TAIWAN, catalogue, checked_url, digest, distributions, download, preserve_on_error, read_json, write

CATALOG = "https://data.gov.tw/dataset/171571"
SOURCE = "kinmen-reviewed-stop-schedule"
FIELDS = ("CountyCode", "TownCode", "Village", "Neighborhood", "Road", "Area", "Lane", "Alley",
          "HouseNumber", "XCoordinate", "YCoordinate")
PIN_FIELDS = {"lat", "lon", "village", "house_reference", "point_basis", "point_source_url"}
# Counts from the reviewed December 2026 register bound the initial migration.
REVIEWED_COUNTS = dict(zip(("0902001", "0902002", "0902003", "0902004", "0902005", "0902006"),
                           (9558, 4575, 8181, 8850, 1997, 8)))
TOWNS = dict(zip(("0902001", "0902002", "0902003", "0902004", "0902005", "0902006"),
                 ("金城鎮", "金沙鎮", "金湖鎮", "金寧鄉", "烈嶼鄉", "烏坵鄉")))
SIDES = {"前": "in_front", "前空地": "in_front", "前廣場": "in_front", "旁": "beside", "後方": "behind"}


def printed_house(label):
    label = unicodedata.normalize("NFKC", label)
    match = re.fullmatch(r"([一-龥]+)(\d+)(?:[-之](\d+))?號(前空地|前廣場|前|旁|後方)?", label)
    if not match:
        return None
    street, number, sub, side = match.groups()
    # An ascending hyphenated pair can be a street range.
    if "-" in label and int(sub) >= int(number):
        return None
    house = street + number + ("之" + sub if sub else "") + "號"
    return house, SIDES.get(side)


def build_points(rows, visits):
    from pyproj import Transformer
    targets = {(r["district"], r["addr"]): house for r in visits if r.get("visit_kind") != "segment"
               if (house := printed_house(r["addr"]))}
    wanted = {(town, house) for (town, _), (house, _) in targets.items()}
    candidates = defaultdict(set)
    for row in rows:
        if row["CountyCode"] != "09020" or row["TownCode"] not in TOWNS:
            raise ValueError("Unknown county/town in Kinmen house register")
        town = TOWNS[row["TownCode"]]
        address = "".join(row[k] for k in ("Road", "Area", "Lane", "Alley", "HouseNumber"))
        house = unicodedata.normalize("NFKC", address)
        if (town, house) in wanted:
            candidates[town, house].add((row["Village"], row["XCoordinate"], row["YCoordinate"]))
    transform = Transformer.from_crs("EPSG:3825", "EPSG:4326", always_xy=True)
    points = {}
    for (town, label), (house, side) in sorted(targets.items()):
        matches = candidates[town, house]
        if len(matches) != 1:
            continue
        village, x, y = next(iter(matches))
        if not village or not x or not y:
            continue
        lon, lat = transform.transform(float(x), float(y), errcheck=True)
        point = {"district": town, "village": village, "lat": round(lat, 6), "lon": round(lon, 6)}
        if side:
            point["house_reference"] = {"address": house, "pickup_side": side}
        points[town + "/" + label] = point
    keys = list(points)
    coordinates = [[p["district"], p["lat"], p["lon"]] for p in points.values()]
    result = subprocess.run(["node", str(ROOT / "crates/trash-data/src/check-district-points.mjs"), "kinmen"],
                            input=json.dumps(coordinates), text=True, capture_output=True, check=True)
    for index in json.loads(result.stdout):
        del points[keys[index]]
    return points


def row_digest(rows):
    # The government quality copy can change JSON serialization and row order.
    values = sorted(tuple(row[k] for k in FIELDS) for row in rows)
    return digest(json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode())


def fetch_register(old, meta):
    if (str(meta.get("datasetId")) != "171571" or meta.get("publisherOID") != "2.16.886.101.90024.20002.20069"
            or meta.get("identifier") != "371020000A-QcVQ"):
        raise ValueError("Review the Kinmen Civil Affairs dataset identity")
    entries = distributions(meta, "JSON")
    if len(entries) != 1 or {f["name"] for f in entries[0]["resourceField"]} != set(FIELDS):
        raise ValueError("Kinmen register distribution or address fields changed")
    entry = entries[0]
    url = checked_url(entry["resourceDownloadUrl"], {"ws.kinmen.gov.tw"})
    if not urlsplit(url).path.lower().endswith(".json"):
        raise ValueError("Expected an official Kinmen JSON file")
    revised = datetime.fromisoformat(meta["modifiedDate"])
    if revised > datetime.now(TAIWAN).replace(tzinfo=None) or (
            old.get("catalogue_revision") and revised < datetime.fromisoformat(old["catalogue_revision"])):
        raise ValueError("Future or superseded Kinmen catalogue revision")
    try:
        body = download(url, {"ws.kinmen.gov.tw"}, 32 << 20)
        transport = {"url": url, "sha256": digest(body)}
    except (OSError, IncompleteRead):
        body, transport = quality_copy(meta, entry, "JSON", 32 << 20)
    return json.loads(body), url, revised.isoformat(timespec="seconds"), transport


def validate_rows(rows, baseline):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Empty or invalid Kinmen JSON register")
    counts = Counter()
    for row in rows:
        if (not isinstance(row, dict) or set(row) != set(FIELDS) or any(not isinstance(v, str) for v in row.values())
                or row["CountyCode"] != "09020" or row["TownCode"] not in TOWNS
                or not row["HouseNumber"].strip() or not row["Village"].strip()):
            raise ValueError("Missing address identity or unexpected county/township in the Kinmen register")
        x, y = float(row["XCoordinate"]), float(row["YCoordinate"])
        if not (math.isfinite(x) and math.isfinite(y) and 100_000 < x < 400_000 and 2_500_000 < y < 3_000_000):
            raise ValueError("Unexpected EPSG:3825 coordinate in the Kinmen register")
        counts[row["TownCode"]] += 1
    if set(counts) != set(TOWNS):
        raise ValueError("Kinmen register does not cover all six townships")
    for town, reviewed_count in baseline.items():
        if counts[town] * 5 < reviewed_count * 4:
            raise ValueError(f"Kinmen register lost over 20% of {TOWNS[town]} house numbers")
    return dict(sorted(counts.items()))


def apply_locations():
    subprocess.run(["cargo", "run", "--quiet", "--locked", "-p", "trash-data", "--", "apply-locations", SOURCE],
                   cwd=ROOT, check=True)


def timetable(snapshot):
    return ({k: v for k, v in snapshot.items() if k != "records"},
            [{k: v for k, v in row.items() if k not in PIN_FIELDS} for row in snapshot["records"]])


def refresh(tmp):
    index = ROOT / "data/stop-locations/kinmen.json"
    snapshot = ROOT / f"data/snapshots/{SOURCE}.json"
    old, schedule = read_json(index), read_json(snapshot)
    if old["catalog"] != CATALOG or old["coordinate_system"] != "EPSG:3825":
        raise ValueError("Kinmen register identity or coordinate reference changed")
    rows, url, revised, transport = fetch_register(old, catalogue(171571))
    counts = validate_rows(rows, old.get("town_counts", REVIEWED_COUNTS))
    fingerprint = row_digest(rows)
    same_rows = fingerprint == old.get("rows_sha256") or transport["sha256"] == old["sha256"]
    if not same_rows:
        if "quality_checked" in transport and not old.get("observed_at"):
            raise ValueError("A changed Kinmen quality copy requires a dated county baseline")
        check_replacement(transport, old.get("observed_at"))
    points = build_points(rows, schedule["records"])
    labels = {r["district"] + "/" + r["addr"] for r in schedule["records"] if r.get("visit_kind") != "segment"}
    missing = sorted((labels & old["points"].keys()) - points.keys())
    if missing:
        raise ValueError("Lost or ambiguous previously verified Kinmen addresses: " + ", ".join(missing))
    new = dict(old, resource=url, points=points, town_counts=counts, rows_sha256=fingerprint, catalogue_revision=revised)
    if not same_rows or not old.get("observed_at") or url != old["resource"]:
        new.update(sha256=transport["sha256"], retrieved_from=transport["url"], observed_at=observed_at(transport))
    report = {"count": len(points), "register_rows": len(rows), "town_counts": counts, "transport": transport,
              "catalogue_revision": revised, "detail": f"Checked {len(rows):,} county house numbers against {len(schedule['records'])} existing visits."}
    if new == old:
        return {"status": "unchanged", **report}
    with preserve_on_error([index, snapshot]):
        write(index, (json.dumps(new, ensure_ascii=False, indent=2) + "\n").encode())
        apply_locations()
        if timetable(read_json(snapshot)) != timetable(schedule):
            raise ValueError("Kinmen address refresh changed a timetable identity, time or citation")
    return {"status": "changed", **report}
