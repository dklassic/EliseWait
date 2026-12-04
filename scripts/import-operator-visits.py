"""Validate a v1 municipal visit export and write private, offline replay inputs."""
import argparse
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import tomllib
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from street_shapes import validate as validate_street_shape

ROOT = Path(__file__).resolve().parents[1]
TAIWAN = timezone(timedelta(hours=8))
STREAMS = {"garbage", "recycling", "food"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_json(content):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "Duplicate JSON field " + key)
            result[key] = value
        return result
    body = json.loads(content, object_pairs_hook=unique)
    require(isinstance(body, dict), "Expected a JSON object")
    return body


def label(row, key):
    value = row.get(key)
    require(isinstance(value, str) and value.strip() and value == value.strip(), f"Invalid {key}")
    return value


def rows(obj, key):
    value = obj.get(key)
    require(isinstance(value, list) and all(isinstance(r, dict) for r in value), f"Expected {key} records")
    return value


def service_date(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value), "Expected YYYY-MM-DD")
    return date.fromisoformat(value)


def instant(value):
    pattern = r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)"
    require(isinstance(value, str) and re.fullmatch(pattern, value), "Timestamp needs RFC 3339 offset and seconds")
    parsed = datetime.fromisoformat(value).astimezone(TAIWAN)
    return parsed


def clock(value):
    require(isinstance(value, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value), "Expected Taiwan HH:MM")
    return int(value[:2]) * 60 + int(value[3:])


def coordinates(row):
    lat, lon = row.get("lat"), row.get("lon")
    if lat is None and lon is None:
        return False
    require(all(type(v) in (int, float) and math.isfinite(v) for v in (lat, lon))
            and 20 <= lat <= 27 and 116 <= lon <= 124, "Invalid Taiwan WGS84 coordinate")
    return True


def schedule(run, snapshots, area_name):
    route, stream, source = (label(run, key) for key in ("route", "stream", "schedule_source"))
    require(stream in STREAMS, "Unknown collection stream")
    label(run, "schedule_ref")
    if "stops" in run:
        stops = rows(run, "stops")
    else:
        require(source in snapshots, f"Supply --schedule for {source}, or include the ordered stops")
        snap, digest = snapshots[source]
        require(run.get("schedule_sha256") == digest, "Schedule file differs from the supplied revision")
        require(snap.get("catalog") == run["schedule_ref"], "Schedule citation differs from supplied snapshot")
        require(snap.get("area") == area_name, "Schedule belongs to a different municipality")
        stops = [r for r in rows(snap, "records") if r.get("route_id") == route]
    require(stops, "No stops for run " + route)
    ids = set()
    for r in stops:
        stop = label(r, "id")
        label(r, "addr")
        label(r, "district")
        require(stop not in ids and r.get("route_id", route) == route, "Duplicate stop visit or wrong route")
        require(type(r.get("sequence")) is int and r["sequence"] > 0 and r.get("route_order_known") is not False
                and r.get("route_complete") is not False, "Unverified or incomplete stop order")
        require(isinstance(r.get("days"), dict) and isinstance(r["days"].get(stream), list), "Missing service weekdays")
        days = r["days"][stream]
        require(all(type(d) is int and 1 <= d <= 7 for d in days) and len(days) == len(set(days)), "Invalid service weekdays")
        start = clock(r.get("time"))
        if r.get("end_time") is not None:
            require(clock(r["end_time"]) >= start, "Inverted pickup window")
        coordinates(r)
        ids.add(stop)
    ordered = sorted(stops, key=lambda r: r["sequence"])
    require([r["sequence"] for r in ordered] == list(range(1, len(stops) + 1)), "Missing or duplicate stop sequence")
    # Variants on different weekdays can have distinct timetables.
    for day in range(1, 8):
        times = [r["time"] for r in ordered if day in r["days"][stream]]
        require(times == sorted(times), "Scheduled stops move backwards in time")
    records = [dict(r, route_id=route, lat=r.get("lat"), lon=r.get("lon")) for r in ordered]
    return {"source_id": source, "area": area_name, "catalog": run["schedule_ref"], "records": records}


def load_packet(packet, snapshots):
    require(type(packet.get("version")) is int and packet["version"] == 1, "Unsupported operator export version")
    label(packet, "operator")
    label(packet, "reuse_ref")
    areas = {a["id"]: a["name_zh"] for a in tomllib.loads((ROOT / "data/areas.toml").read_text())["area"]}
    require(packet.get("area") in areas, "Unrecognized municipal area")
    kind = packet.get("evidence_kind")
    require(kind in ("public_sample", "synthetic", "operator_verified"), "Missing evidence kind")
    exported = instant(packet.get("exported_at"))
    runs, keys, assignments, fixes, arrivals = {}, set(), {}, {}, {}
    for run in rows(packet, "runs"):
        key, stream = label(run, "id"), label(run, "stream")
        identity = (label(run, "route"), stream)
        require(key not in runs and identity not in keys, "Duplicate run or route/stream")
        keys.add(identity)
        snap = schedule(run, snapshots, areas[packet["area"]])
        cal = run.get("calendar", {})
        require(isinstance(cal, dict) and cal.get("coverage") in ("sample", "complete"), "Declare calendar coverage")
        require(isinstance(cal.get("dates"), list) and cal["dates"], "Missing service dates")
        dates = {service_date(day) for day in cal["dates"]}
        require(len(dates) == len(cal["dates"]), "Duplicate service date")
        label(cal, "ref")
        if cal["coverage"] == "complete":
            require(max(dates) <= exported.date(), "Complete service register includes future dates")
        defects = run.get("matching_defects", [])
        require(isinstance(defects, list) and all(isinstance(d, str) and d.strip() for d in defects),
                "Invalid matching defects")
        by_stop = {row["id"]: row for row in snap["records"]}
        active = {d for row in by_stop.values() for d in row["days"][stream]}
        require(all(day.isoweekday() in active for day in dates), "No scheduled visits for a service date")
        if "street_shape" in run:
            original = snapshots.get(run["schedule_source"])
            require(original and run.get("schedule_sha256") == original[1] and "stops" not in run,
                    "A published street shape requires its exact --schedule file")
            shape = validate_street_shape(run["street_shape"], packet["area"], run["schedule_source"], original[1], snap["records"])
            require(shape["route"] == run["route"] and shape["stream"] == run["stream"]
                    and shape["evidence_kind"] == kind, "Street shape differs from packet run, material or evidence kind")
            require(any(shape["valid_from"] <= d.isoformat() <= shape["valid_through"] and
                        d.isoweekday() in shape["weekdays"] for d in dates), "Street shape does not serve any packet date")
            run["street_shape"] = shape
        runs[key] = (run, snap, dates, by_stop)
    require(runs, "Missing runs")
    spans = defaultdict(list)
    declarations = {}
    for row in rows(packet, "assignments"):
        key, run, vehicle = (label(row, k) for k in ("id", "run", "vehicle"))
        require(key not in assignments and run in runs, "Duplicate assignment or unknown run")
        label(row, "ref")
        day = service_date(row.get("date"))
        start, end = instant(row.get("from")), instant(row.get("through"))
        require(day in runs[run][2] and start.date() == day == end.date() and start <= end,
                "Assignment outside registered service day")
        # The dated operator assignment may extend beyond export time; observed events may not.
        for scope in [("run", run), ("vehicle", vehicle)]:
            spans[scope, day].append((start, end, key))
        assignments[key] = (run, day, start, end)
        declarations[key] = label(row, "shared_load_ref") if "shared_load_ref" in row else None
    for (scope, _), intervals in spans.items():
        ordered = sorted(intervals)
        for left, right in zip(ordered, ordered[1:]):
            if left[1] < right[0]:
                continue
            a, b = left[2], right[2]
            first, second = runs[assignments[a][0]][0], runs[assignments[b][0]][0]
            shared_load = (scope[0] == "vehicle" and left[:2] == right[:2]
                           and first["route"] == second["route"] and first["stream"] != second["stream"]
                           and declarations[a] and declarations[a] == declarations[b])
            require(shared_load, f"Overlapping assignments {a} and {b}")

    def replay_record(row, key):
        assignment = label(row, "assignment")
        require(assignment in assignments, "Unknown assignment " + assignment)
        run, day, start, end = assignments[assignment]
        observed = instant(row.get(key))
        require(start <= observed <= end and observed <= exported, "Observation outside assignment or export")
        label(row, "ref")
        return run, day, observed

    source_refs = {r["ref"] for r in packet["assignments"]} | {r["schedule_ref"] for r in packet["runs"]}
    times = set()
    for row in rows(packet, "fixes"):
        key = label(row, "id")
        _, _, observed = replay_record(row, "observed_at")
        received = instant(row.get("received_at"))
        require(observed <= received <= exported and coordinates(row), "Invalid fix receipt or coordinates")
        pair = (row["assignment"], observed)
        require(key not in fixes and pair not in times, "Duplicate fix ID or assignment timestamp")
        times.add(pair)
        source_refs.add(row["ref"])
        fixes[key] = row
    outcomes, truth_refs = {}, set()
    for row in rows(packet, "arrivals"):
        key = label(row, "id")
        run, day, arrived = replay_record(row, "arrived_at")
        stop = label(row, "stop")
        meta, _, _, by_stop = runs[run]
        require(stop in by_stop and day.isoweekday() in by_stop[stop]["days"][meta["stream"]], "Arrival outside scheduled visit")
        require(row.get("kind") in ("operator_stop_event", "field_observation"), "Arrival needs an independent stop event")
        require(row["ref"] not in source_refs and row["ref"] not in truth_refs, "Arrival needs its own independent event reference")
        identity = (run, day, stop)
        require(key not in arrivals and identity not in outcomes, "Duplicate actual arrival")
        truth_refs.add(row["ref"])
        arrivals[key] = row
        outcomes[identity] = {"date": day.isoformat(), "stop": stop, "actual": arrived.strftime("%H:%M:%S"),
                              "truth_kind": row["kind"], "truth_ref": row["ref"]}
    return runs, outcomes


def eligible_targets(stops, stream, day):
    stops = [r for r in stops if day.isoweekday() in r["days"][stream]]
    return {target["id"] for index, target in enumerate(stops)
            if any(5 <= clock(target["time"]) - clock(anchor["time"]) <= 19 for anchor in stops[1:index])}


def write_outputs(stage, packet, runs, outcomes, export_digest):
    def save(name, content):
        (stage / name).write_text(json.dumps(content, ensure_ascii=False, indent=2, allow_nan=False) + "\n")

    # The activity file retains operator metadata, source references and exact original timestamps.
    save("activity.json", {k: v for k, v in packet.items() if k != "runs"})
    manifest = []
    for number, (key, (run, snap, dates, _)) in enumerate(runs.items(), 1):
        entry = {"id": key, "route": run["route"], "stream": run["stream"], "calendar": run["calendar"],
                 "snapshot": f"run-{number}.snapshot.json"}
        save(entry["snapshot"], snap)
        if "street_shape" in run:
            entry["street_shape"] = f"run-{number}.street-shape.json"
            save(entry["street_shape"], run["street_shape"])
        entry["schedule_ref"] = run["schedule_ref"]
        if "schedule_sha256" in run:
            entry["source_snapshot_sha256"] = run["schedule_sha256"]
        entry["snapshot_sha256"] = hashlib.sha256((stage / entry["snapshot"]).read_bytes()).hexdigest()
        if (packet["evidence_kind"] != "public_sample" and run["calendar"]["coverage"] == "complete"
                and len(snap["records"]) >= 2 and all(r.get("end_time") for r in snap["records"])):
            observations = []
            for day in sorted(dates):
                for stop in sorted(eligible_targets(snap["records"], run["stream"], day)):
                    if actual := outcomes.get((key, day, stop)):
                        observations.append(actual)
            entry["evaluation"] = f"run-{number}.evidence.json"
            save(entry["evaluation"], {"version": 1, "evidence_kind": packet["evidence_kind"], "area": packet["area"],
                 "snapshot_source": snap["source_id"], "route": run["route"], "stream": run["stream"],
                 "service_dates": sorted(run["calendar"]["dates"]), "service_calendar_ref": run["calendar"]["ref"],
                 "matching_defects": run.get("matching_defects", []), "observations": observations})
        manifest.append(entry)
    save("manifest.json", {"version": 1, "area": packet["area"], "export_sha256": export_digest,
                           "activity": "activity.json", "runs": manifest})


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("export", type=Path, help="version 1 municipal operator JSON")
    ap.add_argument("--schedule", type=Path, action="append", default=[], help="existing normalized schedule, repeatable")
    ap.add_argument("--out", type=Path, required=True, help="new private output directory")
    args = ap.parse_args()
    content = args.export.read_bytes()
    packet = read_json(content)
    export_digest = hashlib.sha256(content).hexdigest()
    snapshots = {}
    for path in args.schedule:
        content = path.read_bytes()
        snap = read_json(content)
        source = label(snap, "source_id")
        require(source not in snapshots, "Duplicate schedule source " + source)
        snapshots[source] = (snap, hashlib.sha256(content).hexdigest())
    runs, outcomes = load_packet(packet, snapshots)
    require(not args.out.exists(), "Output directory already exists")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out.parent) as tmp:
        stage = Path(tmp) / "export"
        stage.mkdir(mode=0o700)
        write_outputs(stage, packet, runs, outcomes, export_digest)
        os.rename(stage, args.out)
    print(f"Imported {len(runs)} runs, {len(packet['assignments'])} assignments, {len(packet['fixes'])} fixes, {len(outcomes)} explicit arrivals")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError) as exc:
        print(exc, file=sys.stderr)
        sys.exit(1)
