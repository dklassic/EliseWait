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

from island_timetables import EXCLUDED as ISLAND_EXCLUDED
from jian_timetables import SITES as JIAN_FIXED
from yunlin_timetables import SKIP as BEIGANG_EXCLUDED, RETURN as BEIGANG_RETURNS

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
        self.saw_menu = False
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
            self.saw_menu = self.menu = True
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


# Whole routes explicitly designated for institutions or commercial waste.
# A school, market, factory or station in a street route's name is insufficient.
INTERNAL_ROUTE = re.compile(
    r"鎮內各學校|^機關(?:及|、)?學校(?:縣|線|寧埔國小.*)?$|"
    r"(?:各機關學校吊桶|機關學校吊桶[)）]?$|[-－]機關學校$|日間機關、學校收運)|"
    r"事業廢棄物專車|^週[一二三四五六日]事業單位定點清運$|^飯店線(?:[A-Z0-9-]+)?$"
)
OPERATIONAL = re.compile(r"返回隊部|回隊部|回車庫|(?:車庫|隊部)(?:出發|集合)|清潔隊(?:部)?出發|自資收站出發|不對外開放|僅限(?:員工|住戶|會員)")
UNLOCATED = re.compile(r"(?:第?[零一二三四五六七八九十百\d]+(?:站|點|號)?|(?:清運點|停靠點|定點回收站|回收站|第?站點)[-－ ]*\d*|[?？]+|未定|無|沿途|同上)")
DEPOTS = {"車庫", "隊部", "清潔隊", "清潔隊部", "垃圾場", "回收場", "兩棲連", "金西守備隊", "金門監獄", "清潔車庫", "清潔隊車庫"}


# The island/township reviews identify particular unlocatable, operational,
# or excluded premises. Do not restrict a diagram to a previously sampled page.
KAOHSIUNG_EXCLUDED = import_module("import-kaohsiung-townships").EXCLUDE
DISPUTED_JIAN = {code:{address for address, _, qualified in sites if qualified is None}
                 for code, sites in JIAN_FIXED.items()}


# Mixed Qidu 13-1 has public hillside stops and a separate collection of institutional bins.
QIDU_INSTITUTIONAL_BINS = {
    "七堵國小(每週2.4.6/寒暑假週四)",
    "五堵國小 (每週2.4.6/寒暑假週四)",
    "北五堵(兵營)週二/週五",
    "基隆商工",
    "堵南國小(週五)",
    "堵南街〔特教〕週四.週六",
    "明德國中(每週2.4.6/寒暑假週四)",
    "瑪南街/瑪南國小(週五)",
    "百福國中 ( 每週2.4.6/寒暑假週四 )",
    "監理站 ( 每週1.2.6 )",
    "華新二路復興國小(週五)",
    "長興國小(每週2.4.6/寒暑假週四)",
    "高速公路(國道警察) 週五",
}

def resident_stop(code, sequence, address):
    # Lugu's three routes return to this depot between trips and after the last pickup.
    if code in {"M55820001", "M55820002", "M55820003"} and address in {
            "中正路一段236巷3號回清潔隊", "中正路一段236巷3號回清潔隊結束清運"}:
        return False
    if code == "C20610002" and address in QIDU_INSTITUTIONAL_BINS:
        return False
    # Xinyi lists a day's entire route, sometimes with its return to the depot, under one clock.
    if code in {"M55630001", "M55630002", "M55630003", "M55630004"} and (
            "→" in address or (address.startswith("隊部-") and address.endswith("-隊部"))):
        return False
    if address in DEPOTS or OPERATIONAL.search(address) or UNLOCATED.fullmatch(address):
        return False
    if re.search(r"(?:焚化廠|掩埋場|回收場)(?:內|區|卸料區)?$", address):
        return False
    if (address in ISLAND_EXCLUDED.get(code, ()) or address in BEIGANG_EXCLUDED.get(code, ())
            or address in KAOHSIUNG_EXCLUDED.get(code, ()) or address in DISPUTED_JIAN.get(code, ())):
        return False
    if code in BEIGANG_RETURNS and sequence >= BEIGANG_RETURNS[code][0]:
        return False
    if code == "Z21120002" and address in {"敬恆國中小", "西莒發電廠"}:
        return False
    if code == "Z20920003" and (re.search(r"[-、]", address) or address in {"縣府員工宿舍", "介壽污水處理"}):
        return False
    if (code == "II20039" and (sequence, address) != (5, "大雅路二段234巷口（定點）")) or (code, sequence) in {("II10037", 3), ("II20021", 18)}:
        return False
    return True


def reviewed(raw, area, record):
    district, method, code, label, dbid = record[:5]
    diagram = StopDiagram()
    diagram.feed(raw.decode("utf-8-sig"))
    diagram.close()
    same = lambda a, b: clean(a).replace("台", "臺") == clean(b).replace("台", "臺")
    printed_label = diagram.meta.get("清運路線名稱")
    if diagram.links != {dbid}:
        raise ValueError(f"Directory and route diagram differ for {dbid}")
    if not diagram.saw_menu:
        raise ValueError(f"Missing Ministry stop list in {dbid}")
    result = {"area":area, "district":district, "code":code, "label":label,
              "source":f"{ROUTE}?ddsPageID=LINEPIC&dbid={dbid}", "sha256":sha256(raw).hexdigest(), "stops":[]}
    fields = {"縣市別", "鄉鎮市區", "清運路線序號", "清運路線名稱", "清運方式", "清運車輛車號"}
    if fields <= diagram.meta.keys() and not any(diagram.meta.values()) and not diagram.rows:
        result["unavailable"] = "empty_publisher_record"
        return result
    if (diagram.meta.get("清運路線序號") != code or printed_label is None
            or not same(diagram.meta.get("縣市別", ""), area)
            or not same(diagram.meta.get("鄉鎮市區", ""), district)):
        raise ValueError(f"Directory and route diagram differ for {dbid}")
    if not same(printed_label, label):
        result.update(unavailable="conflicting_route_name", diagram_label=printed_label)
        return result
    printed_method = diagram.meta.get("清運方式")
    if printed_method and not same(printed_method, method):
        result["diagram_method"] = printed_method
    if INTERNAL_ROUTE.search(label) or code == "II20024":
        result["unavailable"] = "restricted_service" if code != "II20024" else "ambiguous_stop_identity"
        return result
    sequences, ids, seen_locations = defaultdict(list), {}, set()
    for item in diagram.rows:
        if not item.get("card"):
            continue
        if not re.fullmatch(r"[1-9][0-9]*", item.get("sequence", "")) or not item.get("address"):
            raise ValueError(f"Incomplete named stop in {dbid}")
        sequence, card = int(item["sequence"]), item["card"]
        address, at = item["address"], item.get("time", "")
        stop = [sequence, address, at.zfill(5) if TIME.fullmatch(at) else "", card]
        # Identical markup can recur. One card identifying different visits is ambiguous.
        if card in ids:
            if ids[card] == stop:
                continue
            result.update(stops=[], unavailable="ambiguous_stop_identity")
            return result
        ids[card] = stop
        sequences[sequence].append(stop)
        if not resident_stop(code, sequence, address):
            continue
        if district == "北港鎮" and label.startswith("115年") and (address, at) in seen_locations:
            continue
        seen_locations.add((address, at))
        result["stops"].append(stop)
    if code in BEIGANG_RETURNS:
        seq, caption = BEIGANG_RETURNS[code]
        if [s[1] for s in sequences.get(seq, ())] != [caption]:
            raise ValueError(f"Recheck the published vehicle return on {dbid}")
    repeated = sorted(number for number, rows in sequences.items() if len(rows) > 1)
    if repeated and result["stops"]:
        result["repeated_numbers"] = repeated
    if not result["stops"]:
        result["unavailable"] = "no_resident_stops" if diagram.rows else "no_published_stops"
    return result


def ministry_visit_id(code, sequence, address):
    return f"moenv-{code}-{sequence}-{sha256(address.encode()).hexdigest()[:12]}"


def table_stops(entry, table):
    district, _, code, label, dbid = entry[:5]
    if [table["district"], table["code"], table["label"]] != [district, code, label]:
        raise ValueError("Ministry route table and directory differ for " + dbid)
    if INTERNAL_ROUTE.search(label) or code == "II20024":
        return []
    stops = []
    for sequence, address, at, *_ in table["rows"]:
        if resident_stop(code, sequence, address):
            digest = sha256(address.encode()).hexdigest()[:12]
            stops.append([sequence, address, at, f"row-{sequence}-{digest}"])
    return stops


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


def attach_cards(area, entries, visits, reviews, tables=None):
    """Join native links at build time so a changed local stop can lose its crosswalk."""
    names = Counter((e[0], e[3]) for e in entries)
    by_visit = defaultdict(list)
    for v in visits:
        by_visit[(v["sequence"], v["addr"])].append(v)
    by_id = {v["id"]: v for v in visits}
    native = defaultdict(set)
    count = 0
    for entry in entries:
        district, _, code, label, dbid = entry[:5]
        release = reviews.get(dbid)
        table = (tables or {}).get(dbid) if release is None else None
        if release is None and table is None:
            continue
        if release is not None and (release["area"] != area["name_zh"] or release["code"] != code or
                release.get("district", district) != district or release.get("label", label) != label or
                release["source"] != f"{ROUTE}?ddsPageID=LINEPIC&dbid={dbid}"):
            raise ValueError("Stop card route differs from current directory: " + dbid)
        cards = table_stops(entry, table) if table else [list(stop) for stop in release["stops"]]
        if table and not cards:
            continue
        if len(entry) == 5:
            entry.append(None)
        repeated = release.get("repeated_numbers", []) if release else []
        numbers = Counter(c[0] for c in cards)
        if (not isinstance(repeated, list) or any(type(n) is not int or n < 1 for n in repeated)
                or repeated != sorted(set(repeated))
                or any(n not in repeated for n, count in numbers.items() if count > 1)
                or len({c[3] for c in cards}) != len(cards)):
            raise ValueError("Duplicate published stop in " + dbid)
        if release and release.get("unavailable") == "conflicting_route_name":
            entry[5] = None
        entry.append(cards)
        if table:
            entry.extend([table["checked"], None, {"pages":len(table["pages"]), "total_pages":table["total_pages"]}])
        elif release.get("checked"):
            entry.append(release["checked"])
            if release.get("unavailable"):
                entry.append(release["unavailable"])
        if repeated:
            # Keep the diagram status and table pagination slots distinct.
            entry.extend([None] * (10 - len(entry)))
            entry.append(repeated)
        identities = Counter(tuple(c[:3]) for c in cards) if repeated else {}
        for stop in cards:
            sequence, address, at, card = stop[:4]
            detail = release.get("details", {}).get(card) if release else None
            if (not table and not ID.fullmatch(card)) or not isinstance(sequence, int) or sequence < 1 or not address or (at and not TIME.fullmatch(at)):
                raise ValueError("Invalid published stop in " + dbid)
            if not table:
                count += 1
            matches = []
            candidates = list(by_visit.get((sequence, address), []))
            # Some municipalities corrected the displayed address but retained
            # the original Ministry ID. Require the same authoritative edition.
            original = by_id.get(ministry_visit_id(code, sequence, address))
            if original and original not in candidates and route_identity(original.get("source_url")) == dbid:
                candidates.extend(v for v in by_visit[original["sequence"], original["addr"]] if v not in candidates)
            for v in candidates:
                sources = {route_identity(v.get("source_url"))}
                sources.update(route_identity(c.get("source_url")) for c in v.get("days_correction", {}).values())
                sources.discard(None)
                if sources == {dbid} or (not sources and v["time"] == at and label and names[(district, label)] == 1
                        and v.get("district") == district and v.get("route") == label):
                    matches.append(v)
            if repeated:
                matches = [v for v in matches if route_identity(v.get("source_url")) == dbid
                           and (v["sequence"], v["addr"], v["time"]) == (sequence, address, at)]
                if len(matches) != 1 or identities[(sequence, address, at)] != 1:
                    matches = []
            if len(matches) > 1:
                # Some local tables split one Ministry entry into multiple published visits.
                stop.append({"prefer_local":True, "variants":[
                    {"id":v["id"], "time":v["time"] if v.get("time_basis") != "superseded" else "",
                     "end":v.get("end_time", "")} for v in sorted(matches, key=lambda v: (v["time"],v["id"]))]})
            elif len(matches) == 1:
                v = matches[0]
                prefer_local = v["time"] != at or bool(v.get("time_basis")) or v["addr"] != address or v["sequence"] != sequence
                if not prefer_local and not table:
                    native[v["id"]].add(card)
                disputed_days = any(correction.get("unconfirmed_days") for correction in v.get("days_correction", {}).values())
                info = {"local": v["id"], "prefer_local": prefer_local or disputed_days}
                if v.get("service_year"):
                    info["service_year"] = v["service_year"]
                if v.get("visit_kind") in {"segment", "locality"}:
                    info["visit_kind"] = v["visit_kind"]
                if v.get("route_order_known") is False:
                    info["route_order_known"] = False
                stop.append(info)
            if detail:
                if len(stop) == 4:
                    stop.append({})
                stop[4]["materials"] = detail["materials"]
                if detail.get("reviewed"):
                    stop[4]["materials_reviewed"] = detail["reviewed"]
    area["ministry_published_stop_cards"] = count
    area["ministry_stop_card_ids"] = {v:next(iter(cards)) for v, cards in native.items() if len(cards) == 1}


def load_card_edition(data_dir, directory):
    """Overlay committed regional diagram stages onto the individually reviewed stop tables."""
    edition = json.loads((data_dir / "collection-route-stop-cards.json").read_text())
    reviewed_on = edition["reviewed"]
    date.fromisoformat(reviewed_on)
    routes = edition["routes"]
    for route in routes.values():
        route.setdefault("checked", reviewed_on)
        for detail in route.get("details", {}).values():
            detail.setdefault("reviewed", reviewed_on)
    for path in sorted((data_dir / "collection-route-diagrams").glob("*.json")):
        shard = json.loads(path.read_text())
        if path.stem != shard["area"] or path.stem not in directory["areas"]:
            raise ValueError(f"Unknown Ministry area in {path.name}")
        entries = {entry[4]:entry for entry in directory["areas"][path.stem]}
        for dbid, stage in shard["routes"].items():
            row = entries.get(dbid)
            if (not row or [stage["district"], stage["code"], stage["label"]] != [row[0], row[2], row[3]]
                    or stage["source"] != f"{ROUTE}?ddsPageID=LINEPIC&dbid={dbid}"
                    or not re.fullmatch(r"[0-9a-f]{64}", stage["sha256"]) or date.fromisoformat(stage["checked"]).isoformat() != stage["checked"]):
                raise ValueError(f"Diagram stage differs from directory for {dbid}")
            if stage.get("unavailable") not in (None, "no_published_stops", "no_resident_stops", "restricted_service", "ambiguous_stop_identity", "conflicting_route_name", "empty_publisher_record"):
                raise ValueError("Unknown diagram outcome for " + dbid)
            if bool(stage.get("unavailable")) == bool(stage["stops"]) or "details" in stage:
                raise ValueError("Contradictory Ministry diagram outcome for " + dbid)
            prior = routes.get(dbid, {})
            # A diagram cannot prove new material flags. Carry a previously
            # reviewed table only while the same named, numbered card remains.
            same = {tuple(stop) for stop in prior.get("stops", [])}
            details = {row[3]:prior["details"][row[3]] for row in stage["stops"]
                       if tuple(row) in same and row[3] in prior.get("details", {})}
            if details:
                stage["details"] = details
            routes[dbid] = stage
    return edition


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
