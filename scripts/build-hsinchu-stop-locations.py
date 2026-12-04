# /// script
# requires-python = ">=3.11"
# dependencies = ["pyproj==3.8.0"]
# ///
"""Match Hsinchu's printed pickup addresses to its public house-number register."""
import argparse
import csv
import io
import json
import re
import subprocess
import unicodedata
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen

from pyproj import Transformer

from weekly_csv import csv_evidence
from weekly_io import read_json

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data/stop-locations/hsinchu-city.json"
CATALOG = "https://data.gov.tw/dataset/157547"
BASE = "https://odws.hccg.gov.tw/001/Upload/25/opendataback/9059/800/"
RELEASES = {
    "1001803": ("香山區", "0a1a3db3-ddab-4868-9191-29c2bf5ad28b.csv"),
    "1001802": ("北區", "3f6843a3-1dda-4690-82e2-3a613d0433d9.csv"),
    "1001801": ("東區", "7b0186f0-6bad-45db-8ddf-dfaa97a942da.csv"),
}
SECTIONS = "一二三四五六七八九"


def street_key(address):
    address = unicodedata.normalize("NFKC", address).strip()
    # 一段 and 1段 are the same section. Keep lane, alley and sub-number distinct.
    address = re.sub(r"(?<=[路街])([1-9])段", lambda m: SECTIONS[int(m[1]) - 1] + "段", address)
    # Avoid treating the common ascending street range "12-16號" as a sub-number.
    return re.sub(r"(\d+)-(\d+)號$", lambda m: f"{m[1]}之{m[2]}號"
                  if int(m[2]) < int(m[1]) else m[0], address)


def stop_key(address):
    address = re.sub(r"號(?:前|旁|對面)$", "號", address.strip())
    key = street_key(address)
    # Explicit ranges, intersections, landmarks and non-point addresses remain searchable.
    return key if key.endswith("號") and not re.search(r"[至~～及、(),]|號.+號", key) else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, help="directory of the three original CSV filenames")
    parser.add_argument("--resources", type=Path, help="district-to-URL mapping from the government catalogue")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    urls = json.loads(args.resources.read_bytes()) if args.resources else {}
    previous = read_json(OUTPUT, {}).get("resources", {})
    stops = json.loads((ROOT / "data/snapshots/hsinchu-city-stop-schedule.json").read_text())["records"]
    targets = {row["addr"]: stop_key(row["addr"]) for row in stops}
    needed = set(targets.values()) - {None}
    candidates = defaultdict(set)
    sources = {}
    transform = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)
    for code, (district, filename) in RELEASES.items():
        release = urls.get(district, BASE + filename)
        url = release["url"] if isinstance(release, dict) else release
        if args.directory:
            content = (args.directory / (district + ".csv" if args.resources else filename)).read_bytes()
        else:
            with urlopen(url, timeout=60) as response:
                content = response.read()
        transport = release.get("transport") if isinstance(release, dict) else None
        sources[district] = csv_evidence(url, content, transport, previous.get(district, {}))
        for row in csv.DictReader(io.StringIO(content.decode("utf-8-sig"))):
            if row["鄉鎮市區代碼"] != code or row["省市縣市代碼"] != "10018":
                raise ValueError(f"Unexpected district in {filename}")
            key = street_key(row["地址"])
            if key in needed:
                candidates[key].add((district, row["村里"], row["橫座標"], row["縱座標"]))

    points = {}
    for address, key in sorted(targets.items()):
        matches = candidates.get(key, set())
        if len(matches) != 1:
            continue
        district, village, east, north = next(iter(matches))
        if not east.strip() or not north.strip():
            continue
        lon, lat = transform.transform(float(east), float(north), errcheck=True)
        points[address] = {"district": district, "village": village, "lat": round(lat, 6), "lon": round(lon, 6)}
    addresses = list(points)
    coords = [[p["district"], p["lat"], p["lon"]] for p in points.values()]
    check = subprocess.run(
        ["node", str(ROOT / "crates/trash-data/src/check-district-points.mjs"), "hsinchu-city"],
        input=json.dumps(coords), text=True, capture_output=True, check=True)
    for index in json.loads(check.stdout):
        del points[addresses[index]]
    data = {"catalog": CATALOG, "publisher": "新竹市政府民政處", "license": "https://data.gov.tw/license",
            "resources": sources, "points": points}
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(points)} unique pickup addresses, {sum(r['addr'] in points for r in stops)} scheduled visits")


if __name__ == "__main__":
    main()
