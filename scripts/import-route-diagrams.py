"""Stage locally saved Ministry LINEPIC pages by municipality. This command makes no network requests."""
import argparse
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import json
from tempfile import TemporaryDirectory
import tomllib

from ministry_stop_cards import ID, ROOT, reviewed

def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def write_shard(path, area_id, routes):
    parts = []
    for dbid, route in sorted(routes.items()):
        body = {k:v for k,v in route.items() if k != "stops"}
        parts.append("    " + dump(dbid) + ":" + dump(body)[:-1] + ',"stops":[' +
                     "".join(("\n      " if i == 0 else ",\n      ") + dump(stop) for i,stop in enumerate(route["stops"])) + "]}")
    path.write_text('{\n  "area":' + dump(area_id) + ',\n  "routes":{\n' + ",\n".join(parts) + "\n  }\n}\n")


def read_receipts(path):
    """Freeze the publisher receipts before opening HTML, including during collection."""
    records = {}
    for line in path.read_text().splitlines():
        receipt = json.loads(line)
        if receipt.get("saved") is not True:
            continue
        stamp = datetime.fromisoformat(receipt["received"])
        if stamp.utcoffset() is None:
            raise ValueError("Missing timezone in Ministry source receipt")
        dbid = receipt["id"]
        day = stamp.astimezone(timezone(timedelta(hours=8))).date().isoformat()
        records[dbid] = {"day":day, "sha256":receipt["sha256"], "bytes":receipt.get("bytes")}
    return records


def stage(folder, data, output, checked, selected, receipts, require_complete):
    directory = json.loads((data / "collection-route-directory.json").read_text())
    names = {row["id"]:row for row in tomllib.loads((data / "areas.toml").read_text())["area"]}
    chosen = selected or list(directory["areas"])
    if set(chosen) - directory["areas"].keys():
        raise ValueError("Unknown directory area")
    all_ids = [row[4] for rows in directory["areas"].values() for row in rows]
    if len(all_ids) != len(set(all_ids)) or any(not ID.fullmatch(dbid) for dbid in all_ids):
        raise ValueError("Invalid Ministry directory identities")
    if receipts is not None and receipts.keys() - set(all_ids):
        raise ValueError("Receipt refers to an unknown Ministry directory entry")
    done = set()
    summary = {}
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as work:
        for area in dict.fromkeys(chosen):
            path = output / (area + ".json")
            records = directory["areas"][area]
            published = {r[4] for r in records}
            existing = json.loads(path.read_text()) if path.exists() else {"area":area, "routes":{}}
            if existing["area"] != area or existing["routes"].keys() - published:
                raise ValueError(f"Existing {area} shard contains another directory edition")
            routes = existing["routes"]
            before = set(routes)
            for row in records:
                dbid = row[4]
                html = folder / (dbid + ".html")
                receipt = receipts.get(dbid) if receipts is not None else None
                if receipts is not None and receipt is None:
                    continue
                if not html.is_file():
                    if receipt:
                        raise ValueError("Missing receipted route diagram for " + dbid)
                    continue
                day = receipt["day"] if receipt else checked
                if date.fromisoformat(day).isoformat() != day:
                    raise ValueError("Invalid receipt date for " + dbid)
                if dbid in routes and routes[dbid]["checked"] > day:
                    raise ValueError("Refusing to replace a newer diagram for " + dbid)
                raw = html.read_bytes()
                route = reviewed(raw, names[area]["name_zh"], row)
                if receipt and (route["sha256"] != receipt["sha256"] or receipt["bytes"] not in (None, len(raw))):
                    raise ValueError("Saved route diagram differs from its receipt for " + dbid)
                route["checked"] = day
                routes[dbid] = route
                done.add(dbid)
            missing = sorted(published - routes.keys())
            if require_complete and missing:
                raise ValueError(f"{area}: {len(missing)} directory entries have no saved diagram")
            if done.intersection(published):
                draft = Path(work) / path.name
                write_shard(draft, area, routes)
            summary[area] = {"directory":len(records), "reviewed":len(routes), "added":len(routes.keys() - before),
                             "stops":sum(len(r["stops"]) for r in routes.values()),
                             "unavailable":dict(Counter(r["unavailable"] for r in routes.values() if r.get("unavailable"))),
                             "missing":missing}
        if not done:
            raise ValueError("No saved Ministry route diagrams in the selected areas")
        # No existing file is replaced until every requested page has validated.
        for draft in sorted(Path(work).glob("*.json")):
            draft.replace(output / draft.name)
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Directory of DBID.html route diagrams")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--date", type=date.fromisoformat, help="Taiwan date for a single-day folder")
    source.add_argument("--receipts", type=Path, help="JSONL containing each saved route's id, received timestamp, SHA256 and optional byte count")
    parser.add_argument("--output", type=Path, default=ROOT / "data/collection-route-diagrams")
    parser.add_argument("--area", action="append", help="Stage a named area; repeat for additional areas")
    parser.add_argument("--require-complete", action="store_true", help="Require a reviewed diagram for every selected directory entry")
    parser.add_argument("--report", type=Path, help="Write per-area counts and missing DBIDs to this local JSON path")
    args = parser.parse_args()
    receipts = read_receipts(args.receipts) if args.receipts else None
    result = stage(args.folder, ROOT / "data", args.output, args.date and args.date.isoformat(),
                   args.area, receipts, args.require_complete)
    if args.report:
        args.report.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    for area, stats in result.items():
        print(f"{area}: {stats['reviewed']}/{stats['directory']} diagrams, {stats['stops']} searchable stops")


if __name__ == "__main__":
    main()
