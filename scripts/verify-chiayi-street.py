# /// script
# requires-python = ">=3.12"
# dependencies = ["pyproj==3.8.0"]
# ///
"""Verify the reviewed Guohua Street references against three locally supplied official files."""
import argparse
import csv
import hashlib
import json
from math import hypot
from pathlib import Path
from xml.etree import ElementTree

from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
EDITION = "94eef1f6e8edeeb7cdb601abc0d50c94eb42d0ab139b2c851e6239e95f848e98"


def verify(houses, east, west):
    trip = json.loads((ROOT / "data/vehicle-reviews/chiayi-guohua.json").read_bytes())
    if hashlib.sha256(houses.read_bytes()).hexdigest() != EDITION:
        raise ValueError("Doorplate edition changed. Review its coordinates before renewal.")
    crossings = []
    for district, path in (("東區", east), ("西區", west)):
        root = ElementTree.parse(path).getroot()
        if root.tag != "crossRoads":
            raise ValueError("Expected NLSC COM_016 crossRoads")
        for crossing in root.findall("crossRoad"):
            point = [round(float(crossing.findtext(axis)), 7) for axis in ("y", "x")]
            crossings.append((district, crossing.findtext("name"), point))
    targets = [(trip["entrance"], trip["entry_point"])]
    for stop in trip["stops"]:
        if "point" in stop:
            street, counterpart = stop["addr"].split("、")
            if street != trip["street"] or not counterpart.endswith("口"):
                raise ValueError("Timetable crossing label changed")
            targets.append((counterpart[:-1], stop["point"]))
    for name, expected in targets:
        if [(district, point) for district, road, point in crossings if road == name] != [(trip["district"], expected)]:
            raise ValueError(f"Ambiguous or changed NLSC crossing {name}")

    project = Transformer.from_crs(3826, 4326, always_xy=True)
    points = set()
    with houses.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            if (row["鄉鎮市區代碼"] != "1002002" or row["街路段"] != trip["street"] or
                    any(row[key] for key in ("巷", "弄", "地區"))):
                continue
            lon, lat = project.transform(float(row["橫座標"]), float(row["縱座標"]), errcheck=True)
            if 23.47382 <= lat <= 23.48379:
                points.add((round(lat, 6), round(lon, 6)))
    references = []
    for lat, lon in sorted(points, reverse=True):
        if all(hypot((lat - a) * 111200, (lon - b) * 101920) >= 12 for a, b in references):
            references.append([lat, lon])
    if references != trip["street_points"]:
        raise ValueError("Street reference doorplates differ from the checked publication")
    print(f"Verified {len(targets)} named crossings and {len(references)} distinct Guohua Street doorplate references.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("houses", "east", "west"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    verify(args.houses, args.east, args.west)
