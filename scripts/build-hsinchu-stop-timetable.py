"""Match the EPB's downloaded all-stops ODS to the dated open route register, offline."""
import argparse
import hashlib
import json
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://7966.hccg.gov.tw/WEB/schedule.html?_f=web"
LICENSE = "https://www.hccepb.gov.tw/about-open.php"
TABLE = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
HEAD = ["行政區", "清運點", "地址", "清運路線", "清運方式", "清運日", "清運時間", "資收日", "資收時間"]


def weekdays(value):
    if value == "無":
        return []
    labels = value.split(",")
    days = ["一二三四五六日".index(day) + 1 for day in labels if len(day) == 1 and day in "一二三四五六日"]
    if len(days) != len(labels) or len(days) != len(set(days)):
        raise ValueError("Unrecognized weekday list " + value)
    return sorted(days)


def make(path, records, reviewed):
    index = defaultdict(list)
    for row in records:
        index[(row["route"], row["addr"], row["time"], row["end_time"])].append(row["id"])
    with ZipFile(path) as archive:
        tree = ET.fromstring(archive.read("content.xml"))
    rows = []
    for tr in tree.iter(TABLE + "table-row"):
        fields = ["".join(cell.itertext()).strip() for cell in tr.findall(TABLE + "table-cell")]
        if not any(fields) or fields[0].startswith("Evaluation Only. Created with Aspose.Cells"):
            continue
        rows.append(fields[:9])
    if rows.pop(0) != HEAD:
        raise ValueError("Timetable export headings changed")
    matches = defaultdict(list)
    for district, name, _, route, method, garbage, time, recycling, recycle_time in rows:
        if district not in ("", "東區", "北區", "香山區") or method not in ("定點", "沿街"):
            raise ValueError("Unknown city district or collection method")
        start, end = time.split("~")
        ids = index.get((route, name, start, end), [])
        if len(ids) != 1:
            continue
        recycle_days = weekdays(recycling)
        if recycle_days and recycle_time != time or not recycle_days and recycle_time != "無資收":
            raise ValueError("Recycling window requires an independent time")
        matches[ids[0]].append({"start":start,"end":end,"district":district,"garbage":weekdays(garbage),"recycling":recycle_days})
    visits = {key: rows[0] for key, rows in matches.items() if len(rows) == 1}
    if not visits:
        raise ValueError("Timetable does not match any released visit")
    return {"title":"新竹市清運車便民查詢網 · 清運班表","publisher":"新竹市環境保護局",
            "source_url":SOURCE, "license_url":LICENSE, "reviewed":reviewed, "sha256":hashlib.sha256(path.read_bytes()).hexdigest(),
            "published_rows":len(rows),"visits":visits}


if __name__ == "__main__":
    from datetime import date
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ods", type=Path)
    parser.add_argument("--reviewed", required=True, type=date.fromisoformat)
    args = parser.parse_args()
    snapshot = ROOT / "data/snapshots/hsinchu-city-stop-schedule.json"
    edition = make(args.ods, json.loads(snapshot.read_bytes())["records"], str(args.reviewed))
    destination = ROOT / "data/stop-timetables/hsinchu-city.json"
    records = edition.pop("visits")
    # Keep one keyed visit per line so edition changes remain individually reviewable.
    header = json.dumps(edition, ensure_ascii=False, indent=2)[:-2]
    lines = [f'    "{key}":' + json.dumps(value, ensure_ascii=False, separators=(",", ":")) for key,value in sorted(records.items())]
    destination.write_text(header + ',\n  "visits":{\n' + ',\n'.join(lines) + '\n  }\n}\n')
    print(f"{len(records)} matched visits from {edition['published_rows']} published timetable rows.")
