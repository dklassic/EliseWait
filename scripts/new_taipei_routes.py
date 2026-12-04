"""Bind a New Taipei progress review to the published stop order and pickup times."""
import argparse
from collections import defaultdict
from datetime import date
from hashlib import sha256
import json
from pathlib import Path


def signatures(records, weekday):
    lines = defaultdict(list)
    for row in records:
        if row.get("time_basis") == "superseded" or weekday not in row.get("days", {}).get("garbage", []):
            continue
        fields = [row.get(key) for key in ("id", "sequence", "district", "route", "run", "addr",
                                            "time", "end_time", "lat", "lon")]
        lines[row["route_id"]].append(fields)
    result = {}
    for line, stops in lines.items():
        ordered = sorted(stops, key=lambda values: (values[1], values[0]))
        data = json.dumps(ordered, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        result[line] = sha256(data).hexdigest()
    return result


def apply_route_review(config, records, review):
    """A new timetable can withdraw one line without interrupting the citywide fleet."""
    day = config["reviewed_weekday"]
    lines = config["routes"]
    if (date.fromisoformat(review["reviewed"]).isoweekday() != day or len(set(lines)) != len(lines)
            or any(line not in review["route_signatures"] for line in lines)):
        raise ValueError("Missing New Taipei route review or mismatched reference weekday")
    current = signatures(records, day)
    config["routes"] = [line for line in lines if current.get(line) == review["route_signatures"][line]]
    config["changed_timetables"] = sorted(set(lines) - set(config["routes"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("timetable", type=Path)
    parser.add_argument("review", type=Path, nargs="+", help="Outputs of review-new-taipei-routes.mjs")
    parser.add_argument("--lines", nargs="+", required=True, help="Reviewed line IDs to publish")
    args = parser.parse_args()
    snapshot = json.loads(args.timetable.read_text())
    reports = [json.loads(path.read_text()) for path in args.review]
    dates = {report["date"] for report in reports}
    if len(dates) != 1 or snapshot["source_id"] != "new-taipei-stop-schedule":
        raise ValueError("Expected one service date and the official New Taipei timetable")
    reviewed = dates.pop()
    approved = {item["id"] for report in reports for item in report["routes"] if item["qualified"]}
    current = signatures(snapshot["records"], date.fromisoformat(reviewed).isoweekday())
    if set(args.lines) - (approved & current.keys()):
        raise ValueError("Requested line has no matching progress review and timetable")
    print(json.dumps({"reviewed":reviewed, "timetable_sha256_at_review":snapshot["resources"]["stops"]["sha256"],
        "route_signatures":{line:current[line] for line in sorted(set(args.lines))}}, indent=2))


if __name__ == "__main__":
    main()
