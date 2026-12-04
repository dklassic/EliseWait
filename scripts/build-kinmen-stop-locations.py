# /// script
# requires-python = ">=3.12"
# dependencies = ["pyproj==3.8.0"]
# ///
"""Join published Kinmen pickup labels to a local copy of the county's house-number register."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re
import subprocess
import unicodedata

from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
CATALOG = "https://data.gov.tw/dataset/171571"
RESOURCE = "https://ws.kinmen.gov.tw/001/Upload/0/relfile/0/0/aa363159-f5a2-44b1-aa05-8bcc834e63fe.json"
DIGEST = "a037a9198a49ccd144283bcce0e80840f9dcfa9e9c231051df186870d622349e"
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("register", type=Path)
    parser.add_argument("--snapshot", type=Path, default=ROOT / "data/snapshots/kinmen-reviewed-stop-schedule.json")
    parser.add_argument("--output", type=Path, default=ROOT / "data/stop-locations/kinmen.json")
    args = parser.parse_args()
    raw = args.register.read_bytes()
    if hashlib.sha256(raw).hexdigest() != DIGEST:
        raise ValueError("Kinmen Civil Affairs register does not match the reviewed release")
    visits = json.loads(args.snapshot.read_bytes())["records"]
    targets = {(r["district"], r["addr"]): house for r in visits if r.get("visit_kind") != "segment"
               if (house := printed_house(r["addr"]))}
    wanted = {(town, house) for (town, _), (house, _) in targets.items()}
    candidates = defaultdict(set)
    for row in json.loads(raw):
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
    register = {
        "catalog": CATALOG, "publisher": "金門縣政府民政處", "license": "https://data.gov.tw/license",
        "resource": RESOURCE, "sha256": DIGEST, "coordinate_system": "EPSG:3825", "points": points,
    }
    args.output.write_text(json.dumps(register, ensure_ascii=False, indent=2) + "\n")
    print(len(points), "unique mapped Kinmen township/address pairs")


if __name__ == "__main__":
    main()
