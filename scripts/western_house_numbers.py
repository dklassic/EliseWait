# /// script
# requires-python = ">=3.12"
# dependencies = ["pyproj==3.8.0"]
# ///
"""Match published Miaoli and Pingtung pickup addresses to their county house-number registers."""
import argparse
import csv
from collections import defaultdict
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import unicodedata
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
# NLSC township boundary dataset 7441, TOWNCODE without the trailing zero.
COUNTIES = {
    "miaoli": {
        "name": "苗栗縣", "code": "10005", "dataset": 178083, "host": "webws.miaoli.gov.tw",
        "oid": "2.16.886.101.90007.20002",
        "towns": "苗栗市 苑裡鎮 通霄鎮 竹南鎮 頭份市 後龍鎮 卓蘭鎮 大湖鄉 公館鄉 銅鑼鄉 南庄鄉 頭屋鄉 三義鄉 西湖鄉 造橋鄉 三灣鄉 獅潭鄉 泰安鄉",
    },
    "pingtung": {
        "name": "屏東縣", "code": "10013", "dataset": 170847, "host": "www-ws.pthg.gov.tw",
        "oid": "2.16.886.101.90019.20002",
        "towns": "屏東市 潮州鎮 東港鎮 恆春鎮 萬丹鄉 長治鄉 麟洛鄉 九如鄉 里港鄉 鹽埔鄉 高樹鄉 萬巒鄉 內埔鄉 竹田鄉 新埤鄉 枋寮鄉 新園鄉 崁頂鄉 林邊鄉 南州鄉 佳冬鄉 琉球鄉 車城鄉 滿州鄉 枋山鄉 三地門鄉 霧臺鄉 瑪家鄉 泰武鄉 來義鄉 春日鄉 獅子鄉 牡丹鄉",
    },
}
FIELDS = ("街、路段", "地區", "巷", "弄", "號")
SIDES = {"斜對面": "diagonally_opposite", "對面": "opposite", "前": "in_front", "旁": "beside", "後方": "behind"}
SECTIONS = "一二三四五六七八九"


def normalize(text):
    return re.sub(r"(?<=[路街])([1-9])段", lambda m: SECTIONS[int(m[1]) - 1] + "段",
                  "".join(unicodedata.normalize("NFKC", text).split()))


def printed_house(area, district, label):
    address = normalize(label).removeprefix(COUNTIES[area]["name"]).removeprefix(district)
    side = None
    for suffix, relation in SIDES.items():
        if address.endswith(suffix):
            address, side = address.removesuffix(suffix), relation
            break
    # A single complete house number only. Hyphens can indicate ranges; leave
    # them, intersections, multiple places and other qualifiers unresolved.
    if not re.fullmatch(r"[\u3400-\u9fff][\u3400-\u9fff0-9]*[0-9]號(?:之[0-9]+)?", address):
        return None
    if address.count("號") != 1 or any(token in address for token in ("至", "與", "及", "起點", "迴轉", "路口", "巷前")):
        return None
    return address, side


def matching_houses(area, register, wanted):
    county = COUNTIES[area]
    towns = {county["code"] + f"{i:02}": name for i, name in enumerate(county["towns"].split(), 1)}
    candidates = defaultdict(list)
    rows = csv.DictReader(register)
    required = {"省市縣市代碼", "鄉鎮市區代碼", "村里", "鄰", "橫座標", "縱座標", *FIELDS}
    if not required <= set(rows.fieldnames or []):
        raise ValueError("Expected the county house-number register columns")
    for r in rows:
        town = towns.get(r["鄉鎮市區代碼"])
        if r["省市縣市代碼"] != county["code"] or not town:
            raise ValueError("Unexpected county or township in the address register")
        house = normalize("".join(r[k] for k in FIELDS))
        if not house or not r["村里"]:
            continue
        # The publisher sometimes prints the village or neighbourhood before the
        # house. Accept that spelling only if the same register row supplies it.
        village = r["村里"]
        prefixes = {"", village}
        if r["鄰"].strip().isdigit():
            neighborhood = str(int(r["鄰"])) + "鄰"
            prefixes.update((neighborhood, village + neighborhood))
        for prefix in prefixes:
            key = town, prefix + house
            if key in wanted:
                candidates[key].append((village, house, r["橫座標"], r["縱座標"]))

    return candidates


def build(area, register, visits):
    from pyproj import Transformer

    targets = {(r["district"], r["addr"]): house for r in visits if r.get("visit_kind") != "segment"
               if (house := printed_house(area, r["district"], r["addr"]))}
    wanted = {(town, house) for (town, _), (house, _) in targets.items()}
    candidates = matching_houses(area, register, wanted)
    transform = Transformer.from_crs("EPSG:3826", "EPSG:4326", always_xy=True)
    points = {}
    for (town, label), (house, side) in sorted(targets.items()):
        matches = candidates[town, house]
        if len(matches) != 1:
            continue
        village, registered, x, y = matches[0]
        if not x.strip() or not y.strip():
            continue
        lon, lat = transform.transform(float(x), float(y), errcheck=True)
        point = {"district": town, "village": village, "lat": round(lat, 6), "lon": round(lon, 6)}
        if side:
            point["house_reference"] = {"address": registered, "pickup_side": side}
        points[town + "/" + label] = point
    coordinates = [[p["district"], p["lat"], p["lon"]] for p in points.values()]
    result = subprocess.run(["node", str(ROOT / "crates/trash-data/src/check-district-points.mjs"), area],
                            input=json.dumps(coordinates), text=True, capture_output=True, check=True)
    keys = list(points)
    for index in json.loads(result.stdout):
        del points[keys[index]]
    return points


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("area", choices=COUNTIES)
    parser.add_argument("register", type=Path)
    parser.add_argument("--release", type=Path, required=True, help="Resource URL and SHA-256 of the official CSV")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    raw, meta = args.register.read_bytes(), json.loads(args.release.read_bytes())
    county = COUNTIES[args.area]
    if "catalog" in meta:
        # A checked-in index also carries everything needed for an offline rebuild.
        meta = {**meta, "dataset": int(meta["catalog"].removeprefix("https://data.gov.tw/dataset/")),
                "published": meta["publisher_published"], "modified": meta["publisher_updated"]}
    if hashlib.sha256(raw).hexdigest() != meta["sha256"] or urlsplit(meta["resource"]).hostname != county["host"]:
        raise ValueError("CSV content or publisher differs from its release metadata")
    # Both CSVs verified on 2026-12-04 use Big5/CP950 despite the catalogue CSV's generic encoding field.
    snapshot = ROOT / f"data/snapshots/{args.area}-reviewed-stop-schedule.json"
    visits = json.loads(snapshot.read_bytes())["records"]
    try:
        decoded = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        decoded = raw.decode("cp950")
    points = build(args.area, io.StringIO(decoded), visits)
    index = {"catalog": f"https://data.gov.tw/dataset/{meta['dataset']}", "publisher": county["name"] + "政府",
             "title": meta["title"], "publisher_published": meta["published"], "publisher_updated": meta["modified"],
             "edition": meta["edition"],
             "license": "https://data.gov.tw/license", "coordinate_system": "EPSG:3826",
             "resource": meta["resource"], "sha256": meta["sha256"], "points": points}
    output = args.output or ROOT / f"data/stop-locations/{args.area}.json"
    output.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n")
    print(args.area, len(points), "township/address pairs")


if __name__ == "__main__":
    main()
