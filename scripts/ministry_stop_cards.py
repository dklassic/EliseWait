"""Index the Ministry's stop links from locally saved public route diagrams."""
import argparse
from collections import Counter, defaultdict
from datetime import date
from hashlib import sha256
from html.parser import HTMLParser
from importlib import import_module
from pathlib import Path
import json
import re
import tomllib
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
ROUTE = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx"
CARD = "/dispCore/pmCustom/Route_Cont.aspx"
ID = re.compile(r"[0-9]{1,16}")
TIME = re.compile(r"(?:[01]?[0-9]|2[0-3]):[0-5][0-9]")


def clean(text):
    return " ".join(text.split())


class StopDiagram(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = {}
        self.links = set()
        self.rows = []
        self.menu = False
        self.item = None
        self.field = self.field_tag = self.label = ""
        self.parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get("class") or "").split()
        if tag == "a":
            href = attrs.get("href") or ""
            route = urlsplit(href)
            params = parse_qs(route.query)
            if (route.netloc in ("", "hwms.moenv.gov.tw") and route.scheme in ("", "https")
                    and route.path in ("/dispPageBox/trans.aspx", "/dispPageBox/route/routeCP.aspx")
                    and params.get("ddsPageID") == ["LINEPIC"]):
                self.links.update(params.get("dbid", []))
        if tag == "ul" and "routeMenu" in classes:
            self.menu = True
        if self.menu and tag == "li":
            self.item = {}
        if tag in ("dt", "dd"):
            self.field = self.field_tag = tag
            self.parts = []
        elif self.item is not None:
            if tag == "a" and "btn-mfp" in classes:
                match = re.fullmatch(re.escape(CARD) + r"\?dbid=([0-9]{1,16})", attrs.get("href") or "")
                if not match:
                    raise ValueError("Unexpected Ministry stop link")
                self.item["card"] = match[1]
                self.field, self.field_tag, self.parts = "address", tag, []
            elif tag == "span" and ("time" in classes or "num" in classes):
                self.field, self.field_tag, self.parts = ("time" if "time" in classes else "sequence"), tag, []

    def handle_data(self, text):
        if self.field:
            self.parts.append(text)

    def handle_endtag(self, tag):
        if self.field_tag == tag:
            text = clean("".join(self.parts))
            if self.field == "dt":
                self.label = text
            elif self.field == "dd":
                self.meta[self.label] = text
            elif self.item is not None:
                self.item[self.field] = text
            self.field = self.field_tag = ""
        if tag == "li" and self.item is not None:
            self.rows.append(self.item)
            self.item = None
        if tag == "ul" and self.menu:
            self.menu = False


def reviewed(raw, area, record):
    district, _, code, label, dbid = record
    diagram = StopDiagram()
    diagram.feed(raw.decode("utf-8-sig"))
    same = lambda a, b: clean(a).replace("台", "臺") == clean(b).replace("台", "臺")
    if (diagram.links != {dbid} or diagram.meta.get("清運路線序號") != code
            or not same(diagram.meta.get("清運路線名稱", ""), label)
            or not same(diagram.meta.get("縣市別", ""), area)
            or not same(diagram.meta.get("鄉鎮市區", ""), district)):
        raise ValueError(f"Directory and route diagram differ for {dbid}")
    rows, sequences, ids = [], set(), set()
    for item in diagram.rows:
        if not item.get("card"):
            continue
        if not re.fullmatch(r"[1-9][0-9]*", item.get("sequence", "")) or not item.get("address"):
            raise ValueError(f"Incomplete named stop in {dbid}")
        sequence, card = int(item["sequence"]), item["card"]
        if sequence in sequences or card in ids:
            raise ValueError(f"Repeated sequence or stop card in {dbid}")
        sequences.add(sequence)
        ids.add(card)
        address, at = item["address"], item.get("time", "")
        if re.search("焚化廠|掩埋場|回車庫|回隊部", address):
            continue
        rows.append([sequence, address, at.zfill(5) if TIME.fullmatch(at) else "", card])
    return {"area":area, "code":code, "source":f"{ROUTE}?ddsPageID=LINEPIC&dbid={dbid}",
            "sha256":sha256(raw).hexdigest(), "stops":rows}


def read_materials(raw, sequence, address):
    """Use the same table text/weekday parsing as the Ministry's regular snapshot importer."""
    importer = import_module("import-reviewed-routes")
    table = importer.RouteTable()
    table.feed(raw.decode("utf-8-sig"))
    title = f"清運序 {sequence}：{address}"
    if len(table.rows) != 5 or table.rows[0] != [title] or table.rows[1] != ["類別", "清運時間"]:
        raise ValueError("Stop detail does not describe " + title)
    materials = {}
    for cells, expected, key in zip(table.rows[2:], ("一般垃圾", "廚餘回收", "資源回收"), ("general", "food", "recycling")):
        if len(cells) != 3 or cells[0] != expected:
            raise ValueError("Unexpected material in " + title)
        note, days = cells[1:]
        materials[key] = {"days":importer.weekdays(days) if days else None, "time":note}
    return materials


def route_identity(url):
    if not url:
        return None
    u = urlsplit(url)
    if u.scheme != "https" or u.netloc != "hwms.moenv.gov.tw" or u.path != "/dispPageBox/route/routeCP.aspx":
        return None
    q = parse_qs(u.query)
    ids = q.get("dbid", [])
    return ids[0] if q.get("ddsPageID") == ["LINEINFO"] and len(ids) == 1 and ID.fullmatch(ids[0]) else None


def attach_cards(area, entries, visits, reviews):
    """Join native links at build time so a changed local stop can lose its crosswalk."""
    names = Counter((e[0], e[3]) for e in entries)
    by_visit = defaultdict(list)
    for v in visits:
        by_visit[(v["sequence"], v["addr"])].append(v)
    native = defaultdict(set)
    count = 0
    for entry in entries:
        district, _, code, label, dbid = entry[:5]
        release = reviews.get(dbid)
        if release is None:
            continue
        if (release["area"] != area["name_zh"] or release["code"] != code or
                release["source"] != f"{ROUTE}?ddsPageID=LINEPIC&dbid={dbid}"):
            raise ValueError("Stop card route differs from current directory: " + dbid)
        if len(entry) == 5:
            entry.append(None)
        cards = [list(stop) for stop in release["stops"]]
        if len({c[0] for c in cards}) != len(cards) or len({c[3] for c in cards}) != len(cards):
            raise ValueError("Duplicate published stop in " + dbid)
        entry.append(cards)
        for stop in cards:
            sequence, address, at, card = stop[:4]
            detail = release.get("details", {}).get(card)
            if not ID.fullmatch(card) or not isinstance(sequence, int) or sequence < 1 or not address or (at and not TIME.fullmatch(at)):
                raise ValueError("Invalid published stop in " + dbid)
            count += 1
            matches = []
            for v in by_visit.get((sequence, address), []):
                sources = {route_identity(v.get("source_url"))}
                sources.update(route_identity(c.get("source_url")) for c in v.get("days_correction", {}).values())
                sources.discard(None)
                if sources == {dbid} or (not sources and v["time"] == at and label and names[(district, label)] == 1
                        and v.get("district") == district and v.get("route") == label):
                    matches.append(v)
            if len(matches) > 1:
                # Some local tables split one Ministry entry into multiple published visits.
                stop.append({"prefer_local":True, "variants":[
                    {"id":v["id"], "time":v["time"] if v.get("time_basis") != "superseded" else "",
                     "end":v.get("end_time", "")} for v in sorted(matches, key=lambda v: (v["time"],v["id"]))]})
            elif len(matches) == 1:
                v = matches[0]
                if v["time"] == at and not v.get("time_basis"):
                    native[v["id"]].add(card)
                stop.append({"local": v["id"], "prefer_local": v["time"] != at or bool(v.get("time_basis"))})
            if detail:
                if len(stop) == 4:
                    stop.append({})
                stop[4]["materials"] = detail["materials"]
    area["ministry_published_stop_cards"] = count
    area["ministry_stop_card_ids"] = {v:next(iter(cards)) for v, cards in native.items() if len(cards) == 1}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Reviewed DBID.html route diagram files")
    parser.add_argument("--date", type=date.fromisoformat, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "data/collection-route-stop-cards.json")
    args = parser.parse_args()
    directory = json.loads((ROOT / "data/collection-route-directory.json").read_text())
    areas = {a["id"]: a["name_zh"] for a in tomllib.loads((ROOT / "data/areas.toml").read_text())["area"]}
    routes = {}
    for area, entries in directory["areas"].items():
        for record in entries:
            dbid = record[4]
            path = args.folder / (dbid + ".html")
            if path.is_file():
                review = reviewed(path.read_bytes(), areas[area], record)
                details = {}
                for sequence, address, _, card in review["stops"]:
                    detail = args.folder / ("card-" + card + ".html")
                    if detail.is_file():
                        raw = detail.read_bytes()
                        details[card] = {"sha256":sha256(raw).hexdigest(), "materials":read_materials(raw, sequence, address)}
                if details:
                    review["details"] = details
                routes[dbid] = review
    if not routes:
        raise ValueError("No saved diagrams matched the published directory")
    # One stop per line keeps differences between reviewed editions readable.
    parts = []
    dump = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    for dbid, route in sorted(routes.items()):
        stops = route.pop("stops")
        parts.append("    " + dump(dbid) + ": " + dump(route)[:-1] + ',"stops":[\n      '
                     + ",\n      ".join(map(dump, stops)) + "\n    ]}")
    args.output.write_text('{\n  "reviewed":' + dump(str(args.date)) + ',\n  "routes":{\n'
                           + ",\n".join(parts) + "\n  }\n}\n")


if __name__ == "__main__":
    main()
