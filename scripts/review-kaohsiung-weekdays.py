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
    total = 0
    for url, published in evidence["weekday_sources"].items():
        dbid, = parse_qs(urlparse(url).query)["dbid"]
        raw = (directory / (dbid + ".html")).read_bytes()
        if hashlib.sha256(raw).hexdigest() != published["sha256"]:
            raise ValueError(f"Source digest changed for {url}")
        table = routes.RouteTable()
        table.feed(raw.decode("utf-8-sig"))
        if (table.dbids != {dbid} or table.metadata["縣市別"] != "高雄市" or
                table.metadata["清運路線序號"] != published["ministry_route"] or
                table.metadata["清運車輛車號"] != published["ministry_plate"] or table.rows.count(routes.COLUMNS) != 1):
            raise ValueError(f"Ministry route metadata differs for {url}")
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
            elif stop["time"] != crosswalk["time"]:
                raise ValueError(f"Published stop time differs for {stop['id']}")
            total += 1
    return total


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Archive of Ministry route pages named <dbid>.html")
    print("Verified", check(parser.parse_args().directory), "published weekday crosswalks")
