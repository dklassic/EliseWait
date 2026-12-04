"""Build Taichung's exact house-number matches from its October 2026 WGS84 CSV."""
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
OUTPUT = ROOT / "data/stop-locations/taichung.json"
CATALOG = "https://data.gov.tw/dataset/177460"
RESOURCE = "https://drive.google.com/file/d/1MX65W4YnYdSzDcWyCXwKdkeJL6GbajxN/view?usp=sharing"
RELEASE_SHA256 = "edf6c1135a24b1845785dfdf20d959683b687b78a98f068dc36524fe5185b0f6"
SECTIONS = "一二三四五六七八九"


def street_key(value):
    value = unicodedata.normalize("NFKC", value).strip()
    value = re.sub(r"(?<=\d)-(?=\d+號$)", "之", value)
    return re.sub(r"(?<=[路街])([一二三四五六七八九])段",
                  lambda match: f"{SECTIONS.index(match[1]) + 1}段", value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="municipal CSV linked in the 2026-10 edition of dataset 177460")
    parser.add_argument("--release", type=Path, help="resource, edition and digest of the staged municipal CSV")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    release = json.loads(args.release.read_bytes()) if args.release else {
        "resource": RESOURCE, "edition": "2026-10", "sha256": RELEASE_SHA256}
    with args.csv.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != release["sha256"]:
        raise ValueError("CSV differs from the reviewed October 2026 municipal release")
    visits = json.loads((ROOT / "data/snapshots/taichung-stop-schedule.json").read_text())["records"]
    targets = defaultdict(dict)
    for row in visits:
        address = street_key(row["addr"])
        if row["village"] and re.search(r"[0-9]號$", address) and not re.search(r"[至~～及、(),/]|號.+號", address):
            targets[row["village"], address][row["route_id"]] = row["district"]
    fields = ["街、路段", "地區", "巷", "弄", "號"]
    matches = defaultdict(list)
    with args.csv.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if not {"省市縣市代碼", "鄉鎮市區代碼", "村里", "WGS84緯度", "WGS84經度", *fields}.issubset(reader.fieldnames or []):
            raise ValueError("Missing municipal GIS columns")
        for row in reader:
            if row["省市縣市代碼"] != "66" or not re.fullmatch(r"660\d{4}", row["鄉鎮市區代碼"]):
                raise ValueError("Unexpected municipality or town code")
            key = (row["村里"], street_key("".join(row[f] for f in fields)))
            if key in targets:
                matches[key].append((row["WGS84緯度"], row["WGS84經度"]))
    points = {}
    district_points = []
    for key, candidates in matches.items():
        if len(candidates) != 1 or not all(candidates[0]):
            continue
        lat, lon = (round(float(value), 7) for value in candidates[0])
        if not (23 < lat < 25 and 120 < lon < 122):
            continue
        for stop_group, district in targets[key].items():
            points[stop_group] = [lat, lon]
            district_points.append([district, lat, lon])
    ids = list(points)
    checked = subprocess.run(["node", str(ROOT / "crates/trash-data/src/check-district-points.mjs"), "taichung"],
                             input=json.dumps(district_points), text=True, capture_output=True, check=True)
    for index in json.loads(checked.stdout):
        del points[ids[index]]
    data = {"catalog": CATALOG, "publisher": "臺中市政府數位發展局", "license": "https://data.gov.tw/license",
            "edition": release["edition"], "resource": release["resource"], "sha256": digest, "points": dict(sorted(points.items()))}
    args.output.parent.mkdir(exist_ok=True)
    # Write one reviewed match per line so changes can be diffed across releases.
    header = json.dumps({k: v for k, v in data.items() if k != "points"}, ensure_ascii=False, indent=2)
    body = ",\n".join(f"    {json.dumps(k)}: {json.dumps(v)}" for k, v in data["points"].items())
    args.output.write_text(header[:-2] + ',\n  "points": {\n' + body + '\n  }\n}\n')
    found = [r for r in visits if r["route_id"] in points]
    print(f"{len(points)} stop groups, {len(found)} windows in {len({r['district'] for r in found})} districts")


if __name__ == "__main__":
    main()
