"""Join archived public Taoyuan route-selector results to exact Ministry timetable visits."""
from datetime import date
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://route.tyoem.gov.tw/"
LICENSE = "https://webopenapi.tycg.gov.tw/cp.aspx?n=3423"
SOURCE_ID = "taoyuan-reviewed-stop-schedule"
SCOPES = {"H33420001": ("八德區", "lagi2-002_1_1"), "H33620005": ("復興區", "lagi2-013_1_5")}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def public_rows(folder, name):
    raw = (folder / ("public-" + name + ".json")).read_bytes()
    obj = json.loads(raw)
    require(obj["errCode"] == "0000" and isinstance(obj["result"], list), "invalid municipal publication")
    return obj["result"], sha256(raw).hexdigest()


def route_details(timetable, district, city_id, folder):
    city_area = city_id.split("_")[0]
    routes, district_sha = public_rows(folder, "lagifQueryRouteByTown-" + city_area)
    city, visits_sha = public_rows(folder, "lagifQueryTimeTableDetailByRoute-" + city_id + "-lagi")
    traces, trace_sha = public_rows(folder, "lagifQueryTraceByRoute-" + city_id)
    route = [r for r in routes if r["routing_id"] == city_id]
    require(len(route) == 1 and str(route[0]["ver"]) == city_id.split("_")[1], "changed city route or edition")
    ordered = sorted(timetable, key=lambda r: r["sequence"])
    require(len(ordered) == len(city) > 1, "route length differs")
    require(all(r["district"] == district and r["route"] == route[0]["routing_name"] and r.get("route_complete") is not False
                for r in ordered), "different or incomplete Ministry route")
    points = {}
    weekdays = set(range(1, 8))
    for expected, (local, national) in enumerate(zip(city, ordered), 1):
        require(local["gid"] == city_area and local["seq"] == national["sequence"] == expected and
                local["poi_name"] == national["addr"] and local["arrive_time"] == national["time"] and
                not local["show_memo_time"], f"unmatched visit or alternate time at {expected}")
        days = national["days"]["garbage"]
        weekday_text = local["show_arrive_time"]
        if weekday_text != "班表時間：" + national["time"]:
            day_label = "星期" + ",".join("一二三四五六日"[d-1] for d in days) + "：" + national["time"]
            require(weekday_text == day_label, f"municipal weekday disagreement at {expected}")
        weekdays.intersection_update(days)
        points[national["id"]] = dict(sequence=expected, addr=national["addr"], time=national["time"],
                                      garbage_days=days, city_visit=local["poi_id"], lat=local["lat"], lon=local["lng"])
    require(len(set(p["city_visit"] for p in points.values())) == len(points), "repeated city visit")
    lines = []
    for trace in traces:
        coords = trace["routing_path"].removesuffix("|").split("|")
        require(all(re.fullmatch(r"\d+(\.\d+)?,\d+(\.\d+)?", point) for point in coords), "invalid city path")
        line = [list(map(float, point.split(","))) for point in coords]
        require(len({tuple(p) for p in line}) > 1, "empty line")
        lines.append(line)
    require(lines and weekdays, "no published route path or full-route service day")
    pairs = list(points.values())
    ordered_coords = [[p["lon"], p["lat"]] for p in pairs]
    coords = ordered_coords + [point for line in lines for point in line]
    args = ["node", str(ROOT/"crates/trash-data/src/check-district-points.mjs"), "taoyuan"]
    mismatches = json.loads(subprocess.check_output(args, input=json.dumps([[district, lat, lon] for lon, lat in coords]).encode()))
    require(not mismatches, "point or route vertex outside reviewed district")
    vertices = [point for line in lines for point in line]
    anchors = [nearest_vertex(p["lat"], p["lon"], vertices) for p in pairs]
    distances = [meters for meters, _ in anchors]
    require(max(distances) <= 25, "stop falls outside the published path")
    require(all(a[1] < b[1] for a,b in zip(anchors,anchors[1:])), "street vertices disagree with the published stop order")
    register = dict(district=district, route=route[0]["routing_name"], city_route_id=city_id,
                    source_digests=dict(district_routes=district_sha, city_timetable=visits_sha, city_route_path=trace_sha),
                    max_stop_distance_m=round(max(distances), 1), points=points)
    geometry = dict(type="LineString", coordinates=lines[0]) if len(lines)==1 else dict(type="MultiLineString", coordinates=lines)
    return register, geometry, sorted(weekdays)


def nearest_vertex(lat, lon, vertices):
    lon_scale = 111195 * math.cos(math.radians(lat))
    return min((math.hypot((x-lon)*lon_scale, (y-lat)*111195), i) for i,(x,y) in enumerate(vertices))


def apply_points(rows, code, index):
    route = index["routes"].get(code)
    if route is None:
        return
    points = route["points"]
    require(set(points) == {r["id"] for r in rows}, "Taoyuan stop register and Ministry route membership differ")
    for r in rows:
        p = points[r["id"]]
        require(r["route"] == route["route"] and r["district"] == route["district"] and
                all(p[k] == r[k] for k in ("sequence", "addr", "time")) and p["garbage_days"] == r["days"]["garbage"],
                "Taoyuan stop register differs from the current timetable")
        r.update(lat=p["lat"], lon=p["lon"], point_basis="operator_stop", point_source_url=SOURCE)


def main():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("captures", type=Path)
    parser.add_argument("--reviewed", type=date.fromisoformat, required=True)
    parser.add_argument("--review-through", type=date.fromisoformat, required=True)
    parser.add_argument("--output", type=Path, required=True, help="Write a new register and geometry drafts for review")
    args = parser.parse_args()
    require(args.reviewed <= args.review_through, "invalid local review period")
    snapshot = ROOT/"data/snapshots"/(SOURCE_ID + ".json")
    rows = json.loads(snapshot.read_bytes())["records"]
    index = dict(catalog=SOURCE, license_url=LICENSE, reviewed=args.reviewed.isoformat(),
                 publisher="桃園市政府環境管理處", routes={})
    for code, (district, city_id) in SCOPES.items():
        stops = [r for r in rows if r["route_id"] == code]
        register, geometry, weekdays = route_details(stops, district, city_id, args.captures)
        index["routes"][code] = register
        shape = dict(version=1, area="taoyuan", schedule_source=SOURCE_ID, schedule_sha256=sha256(snapshot.read_bytes()).hexdigest(),
                     evidence_kind="public_sample", route=code, run="", stream="garbage", weekdays=weekdays,
                     valid_from=args.reviewed.isoformat(), valid_through=args.review_through.isoformat(),
                     source_url=SOURCE, license_url=LICENSE, attribution="桃園市政府環境管理處 · " + district + " " + register["route"],
                     geometry=geometry)
        args.output.mkdir(parents=True, exist_ok=True)
        (args.output / ("taoyuan-" + code + "-garbage.json")).write_text(json.dumps(shape, ensure_ascii=False, separators=(",", ":"))+"\n")
    (args.output/"taoyuan.json").write_text(json.dumps(index,ensure_ascii=False,indent=2)+"\n")


if __name__ == "__main__":
    main()
