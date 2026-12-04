"""Validate publisher-supplied street geometry and attach reviewed variants to a released timetable."""
from datetime import date, timedelta
from hashlib import sha256
import json
import math
import re

from bundle_validation import https_link


def require(ok, message):
    if not ok:
        raise ValueError("Street shape: " + message)


def service_date(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value), "invalid service date")
    return date.fromisoformat(value)


def validate(shape, area, source, digest, stops):
    require(isinstance(shape, dict) and type(shape.get("version")) is int and shape["version"] == 1, "invalid version")
    require(shape.get("area") == area and shape.get("schedule_source") == source and
            shape.get("schedule_sha256") == digest and re.fullmatch(r"[0-9a-f]{64}", digest or ""), "wrong area or schedule revision")
    require(shape.get("evidence_kind") in ("operator_verified", "public_sample", "synthetic"), "missing evidence kind")
    for key in ("source_url", "license_url"):
        require(isinstance(shape.get(key), str) and https_link(shape[key]), "missing public " + key)
    for key in ("attribution", "route"):
        require(isinstance(shape.get(key), str) and shape[key].strip() == shape[key] and shape[key], "missing " + key)
    require(isinstance(shape.get("run"), str) and shape.get("stream") in ("garbage", "recycling", "food"), "invalid run or stream")
    start, end = (service_date(shape.get(key)) for key in ("valid_from", "valid_through"))
    require(start <= end, "inverted validity dates")
    days = shape.get("weekdays")
    require(isinstance(days, list) and days and all(type(d) is int and 1 <= d <= 7 for d in days) and
            days == sorted(set(days)), "invalid ISO weekdays")
    visits = [r for r in stops if r.get("route_id") == shape["route"] and (r.get("run") or "") == shape["run"]]
    supported = {d for r in visits for d in r.get("days", {}).get(shape["stream"], [])}
    require(any((start + timedelta(days=i)).isoweekday() in days for i in range(min(7, (end - start).days + 1))),
            "no service weekday in validity dates")
    require(set(days) <= supported, "route, departure, material or weekdays differ from timetable")
    geometry = shape.get("geometry")
    require(isinstance(geometry, dict) and geometry.get("type") in ("LineString", "MultiLineString"), "expected published line geometry")
    coords = geometry.get("coordinates")
    lines = [coords] if geometry["type"] == "LineString" else coords
    require(isinstance(lines, list) and lines, "no line parts")
    for line in lines:
        require(isinstance(line, list) and len(line) >= 2, "incomplete line part")
        for point in line:
            require(isinstance(point, list) and len(point) == 2 and
                    all(type(n) in (float, int) and math.isfinite(n) for n in point) and
                    116 <= point[0] <= 124 and 20 <= point[1] <= 27, "expected WGS84 [longitude, latitude]")
        require(any(p != line[0] for p in line[1:]), "line part collapses to one point")
    # Only public publication fields belong in a distributable artifact.
    fields = ("version", "area", "schedule_source", "schedule_sha256", "evidence_kind", "route", "run", "stream",
              "weekdays", "valid_from", "valid_through", "source_url", "license_url", "attribution")
    return {**{k: shape[k] for k in fields}, "geometry": {"type": geometry["type"], "coordinates": coords}}


def overlapping(a, b):
    if any(a[k] != b[k] for k in ("route", "run", "stream")):
        return False
    first = max(service_date(a["valid_from"]), service_date(b["valid_from"]))
    last = min(service_date(a["valid_through"]), service_date(b["valid_through"]))
    days = set(a["weekdays"]).intersection(b["weekdays"])
    return any((first + timedelta(days=i)).isoweekday() in days for i in range(min(7, (last - first).days + 1)))


def bundle_shapes(directory, snapshot_dir, areas):
    """Promote only reviewed individual documents placed in the publication directory."""
    by_area = {a["id"]: a for a in areas}
    documents = {}
    for path in sorted(directory.glob("*.json")):
        shape = json.loads(path.read_text())
        area = by_area.get(shape.get("area"), {})
        source = area.get("schedule_source")
        require(source and shape.get("schedule_source") == source, "unknown released timetable for " + path.name)
        if source not in documents:
            raw = (snapshot_dir / (source + ".json")).read_bytes()
            documents[source] = (json.loads(raw), sha256(raw).hexdigest(), [])
        snap, digest, entries = documents[source]
        candidate = validate(shape, area["id"], source, digest, snap["records"])
        require(candidate["evidence_kind"] != "synthetic", "synthetic shapes cannot enter a release")
        require(not any(overlapping(candidate, prior) for prior in entries), "ambiguous variant " + path.name)
        raw = json.dumps(candidate, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        asset = "street-shape-" + sha256(raw).hexdigest()
        (snapshot_dir / (asset + ".json")).write_bytes(raw)
        entries.append({k: v for k, v in candidate.items() if k != "geometry"} | {"asset": asset})
    for source, (snap, digest, entries) in documents.items():
        snap["street_shape_schedule_sha256"] = digest
        snap["street_shapes"] = entries
        (snapshot_dir / (source + ".json")).write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")))
