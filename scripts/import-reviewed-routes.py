"""Import locally reviewed Ministry route pages, without contacting the directory.

Supply a UTF-8 HTML file named ROUTE_ID.html per registered route. Additional
reviewed pages can be named ROUTE_ID-2.html, ROUTE_ID-3.html, and so on.
"""
import argparse
from datetime import datetime
import fcntl
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import tempfile
import tomllib
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
COLUMNS = ["清運序", "清運點名稱描述", "清運時間", "一般垃圾", "廚餘回收", "資源回收"]
WEEKDAYS = "一二三四五六日"
STREAMS = ("garbage", "food", "recycling")


class RepeatedStopNumber(ValueError):
    pass


class RouteTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.metadata = {}
        self.rows = []
        self.row = []
        self.field = ""
        self.parts = []
        self.label = ""
        self.last_page = 1
        self.current_page = 1
        self.active_pager = False
        self.dbids = set()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "tr":
            self.row = []
        if tag in ("td", "th", "dt", "dd"):
            self.field = tag
            self.parts = []
        if tag == "li":
            self.active_pager = "active" in (values.get("class") or "").split()
        if values.get("data-page", "").isdigit():
            self.last_page = max(self.last_page, int(values["data-page"]))
            if self.active_pager:
                self.current_page = int(values["data-page"])
        if tag == "a":
            ref = parse_qs(urlsplit(values.get("href") or "").query)
            if ref.get("ddsPageID") in (["LINEINFO"], ["LINEPIC"]):
                self.dbids.update(ref.get("dbid", []))

    def handle_data(self, data):
        if self.field:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "li":
            self.active_pager = False
        if tag == self.field:
            value = " ".join("".join(self.parts).split())
            if tag == "dt":
                self.label = value
            elif tag == "dd":
                self.metadata[self.label] = value
            else:
                self.row.append(value)
            self.field = ""
        if tag == "tr" and self.row:
            self.rows.append(self.row)


def weekdays(value):
    if value in ("0", "無"):
        return []
    labels = re.split(r"[、，,\s]+", value.replace("天", "日").strip())
    if not all(len(day) == 1 and day in WEEKDAYS for day in labels):
        raise ValueError(f"Unrecognized published weekday value {value!r}")
    return sorted({WEEKDAYS.index(day) + 1 for day in labels})


def reviewed_page(source, code, url, page, number):
    table = RouteTable()
    table.feed(page.decode("utf-8-sig"))
    meta = table.metadata
    dbid = parse_qs(urlsplit(url).query).get("dbid")
    if (meta.get("清運路線序號") != code or meta.get("縣市別", "").replace("台", "臺") != source["area"].replace("台", "臺")
            or not dbid or set(dbid) != table.dbids or table.rows.count(COLUMNS) != 1 or table.current_page != number):
        raise ValueError(f"{code} does not match its registered county, government page or table layout")
    district = meta["鄉鎮市區"].replace("台", "臺")
    if district.endswith(("環保局", "環境保護局")):
        district = ""
    rows = []
    complete = True
    seen = set()
    for cells in table.rows[table.rows.index(COLUMNS) + 1:]:
        if len(cells) != 6 or not cells[0].isascii() or not cells[0].isdecimal():
            raise ValueError(f"Unexpected schedule row on {code}: {cells!r}")
        number, address, at, *flags = cells
        sequence = int(number)
        if sequence < 1:
            raise ValueError(f"Invalid sequence {sequence} on {code}")
        if sequence in seen:
            raise RepeatedStopNumber(f"Repeated published stop number {sequence} on {code}")
        seen.add(sequence)
        if not address or not re.fullmatch(r"(?:[01]?\d|2[0-3]):[0-5]\d", at) or not all(flags):
            complete = False
            continue
        days = dict(zip(STREAMS, map(weekdays, flags)))
        if not any(days.values()) or re.search("焚化廠|掩埋場|回車庫|回隊部", address):
            complete = False
            continue
        digest = sha256(address.encode()).hexdigest()[:12]
        rows.append(dict(id=f"moenv-{code}-{sequence}-{digest}", route_id=code, route=meta["清運路線名稱"] or code,
                         sequence=sequence, district=district, addr=address, time=at.zfill(5),
                         days=days, lat=None, lon=None, source_url=url))
        if re.search(r"\S\s*(?:→|➜|->)\s*\S", address):
            rows[-1]["visit_kind"] = "segment"
    return rows, table.last_page, complete


def build_snapshot(source, policy, folder, stamp):
    records = []
    resources = {}
    if source["id"] == "penghu-reviewed-stop-schedule":
        from penghu_timetables import apply_windows, read_windows, reconcile_published_editions
        town_windows = read_windows()
    else:
        town_windows = None
    county = source["id"].removesuffix("-reviewed-stop-schedule")
    county_points = None
    if county in {"kinmen", "miaoli", "pingtung"}:
        county_points = json.loads((ROOT / f"data/stop-locations/{county}.json").read_text())
    city_register = None
    if source["id"] == "chiayi-city-reviewed-stop-schedule":
        from chiayi_timetables import apply as apply_chiayi
        city_register = json.loads((ROOT / "data/stop-locations/chiayi-city.json").read_text())
        chiayi_street = json.loads((ROOT / "data/vehicle-reviews/chiayi-guohua.json").read_text())
    if source["id"] == "taoyuan-reviewed-stop-schedule":
        from taoyuan_route_maps import apply_points
        taoyuan_points = json.loads((ROOT / "data/stop-locations/taoyuan.json").read_text())
    else:
        taoyuan_points = None
    for code, url in sorted(source["resources"].items()):
        content = (folder / (code + ".html")).read_bytes()
        rows, pages, complete = reviewed_page(source, code, url, content, 1)
        digest = sha256(content)
        for number in range(2, pages + 1):
            file = folder / f"{code}-{number}.html"
            if not file.exists():
                complete = False
                continue
            content = file.read_bytes()
            extra, expected, intact = reviewed_page(source, code, url, content, number)
            if expected != pages:
                raise ValueError(f"Page count changed during review for {code}")
            rows.extend(extra)
            complete = complete and intact
            digest.update(content)
        if source["id"] in ("kinmen-reviewed-stop-schedule", "lienchiang-reviewed-stop-schedule"):
            from island_timetables import apply as island_visits
            before = len(rows)
            rows = island_visits(code, rows)
            complete = complete and len(rows) == before
        if county_points:
            for row in rows:
                point = county_points["points"].get(row["district"] + "/" + row["addr"])
                if point and row.get("visit_kind") != "segment":
                    if row["district"] != point["district"]:
                        raise ValueError("House-number township disagrees with the route")
                    row.update(point, point_basis="house_number", point_source_url=county_points["catalog"])
        if town_windows is not None and rows:
            rows, full_town_route = apply_windows(rows, code, town_windows)
            complete = complete and full_town_route
        if source["id"] == "yunlin-reviewed-stop-schedule" and rows and rows[0]["district"] in ("口湖鄉", "北港鎮", "莿桐鄉"):
            from yunlin_timetables import apply as apply_yunlin
            if pages != 1:
                raise ValueError(f"Recheck the Yunlin route page count for {code}")
            original = RouteTable()
            original.feed(content.decode("utf-8-sig"))
            before = len(rows)
            rows = apply_yunlin(rows, code, original.rows)
            complete = complete and before == len(rows)
        if source["id"] == "hualien-reviewed-stop-schedule":
            from jian_timetables import apply as apply_jian
            before = len(rows)
            rows = apply_jian(rows, code)
            complete = complete and before == len(rows)
        if city_register is not None:
            before = {row["sequence"] for row in rows}
            rows = apply_chiayi(rows, code, city_register, chiayi_street)
            complete = complete and before == {row["sequence"] for row in rows}
        if taoyuan_points is not None:
            apply_points(rows, code, taoyuan_points)
        if not rows:
            raise ValueError(f"No eligible stop visits in {code}")
        sequence = {row["sequence"] for row in rows}
        if len({(r["sequence"], r.get("window_part")) for r in rows}) != len(rows):
            raise ValueError(f"Repeated sequence across reviewed pages for {code}")
        if not complete or max(sequence) != len(sequence):
            for row in rows:
                row["route_complete"] = False
        resources[code] = dict(url=url, count=len(rows), sha256=digest.hexdigest())
        records.extend(rows)
    if town_windows is not None:
        reconcile_published_editions(records, town_windows)
    meta = dict(adapter_version=1, area=source["area"], attribution=policy["attribution"],
                catalog=source["catalog"], license=policy["license"], license_url=policy["terms"],
                publisher=source["publisher"], release_year=stamp.year, resources=resources,
                retrieved_at=stamp.isoformat(timespec="seconds").replace("+00:00", "Z"),
                schema_version=1, source_id=source["id"], title=source["title"])
    # Keep the native snapshot convention of one visit per line for review.
    body = json.dumps(meta, sort_keys=True, ensure_ascii=False, indent=2)[:-2]
    lines = [json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
             for row in sorted(records, key=lambda row: row["id"])]
    body += ',\n  "records": [\n    ' + ',\n    '.join(lines) + '\n  ]\n}\n'
    output = ROOT / "data/snapshots" / (source["id"] + ".json")
    return output, body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pages", type=Path)
    parser.add_argument("--source", action="append", required=True, help="Registered manual snapshot ID")
    parser.add_argument("--reviewed-at", required=True, help="Timestamp of the editorial import with time zone")
    args = parser.parse_args()
    stamp = datetime.fromisoformat(args.reviewed_at)
    if stamp.utcoffset() is None:
        parser.error("--reviewed-at requires a timezone")
    registry = tomllib.loads((ROOT / "data/sources.toml").read_text())
    sources = {s["id"]: s for s in registry["source"] if s["weekly"] == "manual_snapshot"}
    (ROOT / "target").mkdir(exist_ok=True)
    with (ROOT / "target/weekly-refresh.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(dir=ROOT / "data/snapshots") as work:
            staged = []
            for key in dict.fromkeys(args.source):
                if key not in sources:
                    parser.error(f"Unknown manual source {key}")
                source = sources[key]
                output, body = build_snapshot(source, registry["reuse"][source["reuse"]], args.pages, stamp)
                draft = Path(work) / output.name
                draft.write_text(body)
                staged.append((draft, output))
            for draft, output in staged:
                draft.replace(output)
                print(output.name)


if __name__ == "__main__":
    main()
