# /// script
# requires-python = ">=3.12"
# dependencies = ["pyproj==3.8.0"]
# ///
"""Match individual Chiayi City pickup addresses to its official house-number register."""
import argparse
import csv
import hashlib
import json
import re
import subprocess
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CATALOG = "https://data.gov.tw/dataset/179401"
RESOURCE = "https://data.chiayi.gov.tw/opendata/api/getResource?oid=3993920c-97cd-4492-b7ec-7ee892d54ece&rid=45e9ea25-c555-439e-94eb-8429f8082713"
DIGEST = "94eef1f6e8edeeb7cdb601abc0d50c94eb42d0ab139b2c851e6239e95f848e98"
DISTRICTS = {"1002001": "東區", "1002002": "西區"}
ADDRESS_FIELDS = ["街路段", "地區", "巷", "弄", "號"]
NOTE = re.compile(r"\((?:定點(?:[0-9]+分鐘)?|[週周][一二三四五六日](?:、(?:[週周])?[一二三四五六日])*)\)$")
SIDES = {"斜對面": "diagonally_opposite", "對面": "opposite", "旁": "beside", "前": "in_front"}
# Individually reviewed variants retain their complete labels in the timetable.
LANDMARKS = {
    "健康三路65號對面(羽球館)": ("健康三路65號", "opposite"),
    "順興五街123號對面空地": ("順興五街123號", "opposite"),
    "文雅街217號大樓前": ("文雅街217號", "in_front"),
}


def house_reference(address):
    normalized = unicodedata.normalize("NFKC", address).strip()
    key = NOTE.sub("", normalized).rstrip()
    if key in LANDMARKS:
        return LANDMARKS[key]
    side = None
    for suffix, relation in SIDES.items():
        if key.endswith(suffix):
            key, side = key.removesuffix(suffix), relation
            break
    if not re.fullmatch(r"[\u3400-\u9fff][\u3400-\u9fff0-9]*[0-9]號(?:之[0-9]+)?", key):
        return None
    if any(token in key for token in ("至", "及", "與", "往")) or key.count("號") != 1:
        return None
    return key, side


def unique_houses(handle, wanted):
    matches = defaultdict(list)
    reader = csv.DictReader(handle)
    required = {"省市縣市代碼", "鄉鎮市區代碼", "村里", "橫座標", "縱座標", *ADDRESS_FIELDS}
    if not required.issubset(reader.fieldnames or []):
        raise ValueError("Missing Chiayi City house-number columns")
    for row in reader:
        district = DISTRICTS.get(row["鄉鎮市區代碼"])
        if row["省市縣市代碼"] != "10020" or not district:
            raise ValueError("Unexpected city or district code")
        key = unicodedata.normalize("NFKC", "".join(row[f] for f in ADDRESS_FIELDS)).strip()
        if key in wanted:
            matches[key].append((district, row["村里"], row["橫座標"], row["縱座標"]))
    return {key: rows[0] for key, rows in matches.items() if len(rows) == 1}


def main():
    from pyproj import Transformer

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="CSV downloaded from Chiayi City through dataset 179401")
    parser.add_argument("--snapshot", type=Path, default=ROOT / "data/snapshots/chiayi-city-reviewed-stop-schedule.json")
    parser.add_argument("--output", type=Path, default=ROOT / "data/stop-locations/chiayi-city.json")
    parser.add_argument("--release", type=Path, help="resource and digest of the staged municipal CSV")
    args = parser.parse_args()
    release = json.loads(args.release.read_bytes()) if args.release else {"resource": RESOURCE, "sha256": DIGEST}
    with args.csv.open("rb") as handle:
        if hashlib.file_digest(handle, "sha256").hexdigest() != release["sha256"]:
            raise ValueError("House-number CSV differs from the reviewed December 2026 release")
    visits = json.loads(args.snapshot.read_text())["records"]
    targets = {row["addr"]: match for row in visits if row.get("visit_kind") != "segment"
               if (match := house_reference(row["addr"]))}
    wanted = {address for address, _side in targets.values()}
    with args.csv.open(encoding="utf-8-sig", newline="") as handle:
        matches = unique_houses(handle, wanted)
    project = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)
    points = {}
    for label, (key, side) in sorted(targets.items()):
        if key not in matches:
            continue
        district, village, east, north = matches[key]
        if not village or "?" in village or not east.strip() or not north.strip():
            continue
        lon, lat = project.transform(float(east), float(north), errcheck=True)
        points[label] = dict(district=district, village=village, lat=round(lat, 6), lon=round(lon, 6))
        if side:
            points[label]["house_reference"] = {"address": key, "pickup_side": side}
    labels = list(points)
    coordinates = [[p["district"], p["lat"], p["lon"]] for p in points.values()]
    checked = subprocess.run(["node", str(ROOT / "crates/trash-data/src/check-district-points.mjs"), "chiayi-city"],
                             input=json.dumps(coordinates), text=True, capture_output=True, check=True)
    for index in json.loads(checked.stdout):
        del points[labels[index]]
    data = dict(catalog=CATALOG, publisher="嘉義市政府", license="https://data.gov.tw/license",
                resource=release["resource"], sha256=release["sha256"], points=points)
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(points)} printed addresses, {sum(r['addr'] in points for r in visits)} scheduled visits")


if __name__ == "__main__":
    main()
