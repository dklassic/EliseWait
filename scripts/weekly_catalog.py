"""Compare dated government release metadata and list upcoming local review deadlines."""
import argparse
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
import re
import tomllib
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from weekly_io import ROOT, TAIWAN, catalogue, json_bytes, read_json, stamp, write

ID = re.compile(r"https://data\.gov\.tw/(?:en/)?datasets?/(\d+)/?")


def public_url(url):
    parsed = urlsplit(url)
    if parsed.username or parsed.password:
        raise ValueError("Unexpected credentials in a catalogue URL")
    params = [(k, "[redacted]" if re.search(r"key|token|signature|password|credential|authorization", k, re.I) else v)
              for k, v in parse_qsl(parsed.query, keep_blank_values=True)]
    return urlunsplit(parsed._replace(query=urlencode(params)))


def edition(meta, today):
    revised = date.fromisoformat(meta["modifiedDate"][:10])
    if revised > today:
        raise ValueError("Future catalogue revision date")
    resources = sorted({(d["resourceFormat"], public_url(d["resourceDownloadUrl"])) for d in meta["distribution"]})
    if not resources or not meta["license"] or not meta["title"].strip():
        raise ValueError("Incomplete catalogue metadata")
    return {"revised": str(revised), "title": meta["title"], "license": meta["license"],
            "resources": [list(item) for item in resources]}


def verify_sources(data, today, fetch=catalogue):
    rows = tomllib.loads((data / "source-records.toml").read_text())["source"]
    registry = tomllib.loads((data / "sources.toml").read_text())
    rows.append(tomllib.loads((data / "location/source.toml").read_text()) | {"url": "https://data.gov.tw/dataset/7441"})
    retired = {entry["catalog"] for entry in registry["source"] if registry["access"][entry["access"]]["automated"] == "withdrawn"}
    ids = {match[1]: row["url"] for row in rows if (match := ID.fullmatch(row["url"]))}
    previous = read_json(data / "weekly/catalog.json", {})
    current = {key: value for key, value in previous.items() if key in ids}
    results = {}

    def check(pair):
        key, url = pair
        if url in retired:
            return key, None, {"status": "withdrawn", "detail": "Publisher withdrew this source."}
        try:
            item = edition(fetch(key), today)
        except Exception as e:
            return key, None, {"status": "failed", "detail": str(e)}
        last = previous.get(key, {})
        changes = [field for field, value in item.items() if last.get(field) != value]
        status = ("baseline" if not last else "changed") if changes else "unchanged"
        result = {"status": status, "url": url}
        if changes:
            result.update(detail="Catalogue " + ", ".join(changes), previous={k: last.get(k) for k in changes},
                          current={k: item[k] for k in changes})
        return key, dict(item, checked=str(today)), result

    with ThreadPoolExecutor(max_workers=2) as pool:
        for key, item, result in pool.map(check, sorted(ids.items())):
            if item is not None:
                current[key] = item
            results["catalog-" + key] = result
    write(data / "weekly/catalog.json", json_bytes(current))
    return results


def review_deadlines(data, today):
    results = {}
    horizon = today + timedelta(days=35)
    areas = tomllib.loads((data / "areas.toml").read_text())["area"]
    map_reviews = {}

    def map_deadline(area, route, expires, feature, source):
        deadline = date.fromisoformat(str(expires))
        if deadline <= horizon:
            map_reviews.setdefault((area, route, deadline), set()).add((feature, source))

    for area in areas:
        if status := area.get("official_stop_status"):
            for scope in [status, *status.get("additional_routes", [])]:
                for stop in scope["stops"]:
                    map_deadline(area["id"], stop.get("route_id", scope.get("route_id")), status["review_through"], "official stop card", status["source_url"])
        for picker in area.get("official_stop_pickers", []):
            map_deadline(area["id"], picker["route"], picker["review_through"], "official stop picker", area["tracker_url"])
        trips = area.get("assigned_trips", []) + [area.get("assigned_trip", {}), area.get("chiayi_trip", {})]
        if review := area.get("chiayi_street_review"):
            assignment = read_json(data / "vehicle-reviews" / (review + ".json"))
            if assignment:
                trips.append(assignment)
            else:
                results[f"{area['id']}-assignment-{review}"] = {
                    "status": "review_required", "detail": "The published vehicle assignment review is missing.",
                    "source": area.get("tracker_url")}
        for trip in trips:
            expires = trip.get("review_until")
            if isinstance(expires, str):
                expires = date.fromisoformat(expires)
            if expires and expires <= horizon:
                name = trip.get("route_id") or trip.get("route") or trip.get("plate") or str(len(results))
                results[f"{area['id']}-assignment-{name}"] = {
                    "status": "review_required", "detail": f"Verify the municipal vehicle assignment before {expires}.",
                    "source": trip.get("source_url")}
    for path in sorted((data / "street-shapes").glob("*.json")):
        shape = read_json(path)
        map_deadline(shape["area"], shape["route"], shape["valid_through"], "street shape", shape["source_url"])
    for (area, route, deadline), items in sorted(map_reviews.items()):
        features = " and ".join(sorted({feature for feature, _ in items}))
        results[f"{area}-route-{route}-{deadline}"] = {
            "status": "review_required", "detail": f"Recheck the {features} for route {route} by {deadline}.",
            "sources": sorted({source for _, source in items})}
    for path in sorted((data / "calendars").glob("*.toml")):
        calendar = tomllib.loads(path.read_text())
        def announced(node):
            if isinstance(node, dict):
                for key, child in node.items():
                    if key in {"exception", "event"} and isinstance(child, list):
                        for entry in child:
                            yield from (str(d) for d in entry.get("dates", []))
                            if entry.get("date"):
                                yield str(entry["date"])
                    yield from announced(child)
            elif isinstance(node, list):
                for child in node:
                    yield from announced(child)
        last = max(announced(calendar), default=None)
        if last is None or last < str(horizon):
            results[path.stem + "-calendar"] = {"status":"review", "detail":
                f"Latest dated notice: {last or 'none'}. Check official notices for the next five weeks.",
                "source":calendar.get("source_url")}
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    today = datetime.now(TAIWAN).date()
    sources = verify_sources(ROOT / "data", today)
    sources.update(review_deadlines(ROOT / "data", today))
    write(args.report, json_bytes({"checked_at":stamp(), "sources": sources}))
    return int(any(r["status"] == "failed" for r in sources.values()))


if __name__ == "__main__":
    raise SystemExit(main())
