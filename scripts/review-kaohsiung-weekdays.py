"""Recheck the Ministry weekday crosswalk against locally preserved, complete route pages."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("reviewed_routes", ROOT / "scripts/import-reviewed-routes.py")
routes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(routes)


def check(directory):
    evidence = json.loads((ROOT / "data/stop-estimate-reviews/kaohsiung.json").read_text())
    snapshot = json.loads((ROOT / "data/snapshots/kaohsiung-gushan-stop-schedule.json").read_text())
    stops = {row["id"]: row for row in snapshot["records"]}
    # A withdrawn forecast still retains its independently published material timetable.
    timetable_routes = evidence["scopes"] + evidence.get("withdrawn_scopes", [])
    total = 0
    for url, published in evidence["weekday_sources"].items():
        query = parse_qs(urlparse(url).query)
        dbid, = query["dbid"]
        page, = query.get("p", ["1"])
        if not dbid.isdecimal() or not page.isdecimal() or int(page) < 1:
            raise ValueError(f"Invalid Ministry page for {url}")
        filename = dbid + ("" if page == "1" else "-" + page) + ".html"
        if published["file"] != filename:
            raise ValueError(f"Evidence filename differs for {url}")
        raw = (directory / filename).read_bytes()
        if hashlib.sha256(raw).hexdigest() != published["sha256"]:
            raise ValueError(f"Source digest changed for {url}")
        table = routes.RouteTable()
        table.feed(raw.decode("utf-8-sig"))
        if (table.dbids != {dbid} or table.metadata["縣市別"] != "高雄市" or
                table.metadata["清運路線序號"] != published["ministry_route"] or
                table.metadata["清運車輛車號"] != published["ministry_plate"] or table.rows.count(routes.COLUMNS) != 1):
            raise ValueError(f"Ministry route metadata differs for {url}")
        if "city_route" in published:
            matching = [scope for scope in timetable_routes if scope["route"] == published["city_route"]
                        and scope["stream"] == "garbage"]
            if (len(matching) != 1 or table.metadata["清運路線名稱"] != published["ministry_name"] or
                    matching[0]["plate"].replace("-", "") != published["ministry_plate"].split("(", 1)[0].replace("-", "")):
                raise ValueError(f"Ministry route or regular plate differs for {url}")
        rows = [row for row in table.rows if len(row) == 6 and row[0].isdigit()]
        for crosswalk in published["visits"]:
            stop = stops[crosswalk["id"]]
            point, = [row for row in rows if int(row[0]) == crosswalk["sequence"]]
            if (point[1] != crosswalk["address"] or point[2].zfill(5) != crosswalk["time"] or
                    routes.weekdays(point[3]) != crosswalk["days"] or stop["days"]["garbage"] != crosswalk["days"] or
                    stop["district"] != table.metadata["鄉鎮市區"] or stop["days_correction"]["garbage"]["source_url"] != url):
                raise ValueError(f"Weekday or address differs for {stop['id']}")
            if crosswalk.get("match") == "exact_address_and_source_position":
                trip = sorted((s for s in stops.values() if s["route_id"] == stop["route_id"]), key=lambda s:s["time"])
                if (stop["time"] != crosswalk["city_time"] or trip[crosswalk["sequence"] - 1]["id"] != stop["id"] or
                        any(r[2] != trip[0]["time"] for r in rows) or trip[0]["addr"] != rows[0][1] or
                        stop["addr"] != point[1] or sum(r[1] == point[1] for r in rows) != 1 or
                        sum(r["addr"] == stop["addr"] for r in trip) != 1):
                    raise ValueError(f"Published route positions differ for {stop['id']}")
            elif crosswalk.get("match") == "district_prefixed_address_and_minute":
                if (stop["district"] != "三民區" or not stop["route_id"].startswith("三民東區-") or
                        not table.metadata["清運路線名稱"].startswith("三民東區") or
                        point[1] != "三民東區" + stop["addr"] or point[2].zfill(5) != stop["time"]):
                    raise ValueError(f"Published Sanmin address or minute differs for {stop['id']}")
            elif crosswalk.get("match") == "address_and_minute" and stop["addr"] != point[1]:
                raise ValueError(f"Published address differs for {stop['id']}")
            elif stop["time"] != crosswalk["time"]:
                raise ValueError(f"Published stop time differs for {stop['id']}")
            total += 1
    return total


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Archive of Ministry route pages named <dbid>.html or <dbid>-<page>.html")
    print("Verified", check(parser.parse_args().directory), "published weekday crosswalks")
