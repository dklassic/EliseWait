"""Compare editor-supplied copies of New Taipei's permit map and district rosters offline."""
from collections import Counter, defaultdict
from html.parser import HTMLParser
import re
import unicodedata
from urllib.parse import urlsplit

from weekly_io import digest


def normalized(text):
    return "".join(unicodedata.normalize("NFKC", text).split()).replace("台", "臺").replace("巿", "市")


class PermitTable(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = {}
        self.lines = None
        self.pin = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag == "td" and "table_info" in classes:
            self.lines = []
            self.pin = None
        elif self.lines is not None and tag == "a" and "map" in classes:
            address = urlsplit(attrs.get("href", "")).path
            self.pin = address.removeprefix("/maps/search/")

    def handle_data(self, data):
        if self.lines is not None:
            self.lines.append(data.strip())

    def handle_endtag(self, tag):
        if tag != "td" or self.lines is None:
            return
        fields = dict(line.split("：", 1) for line in self.lines if "：" in line)
        number = fields.get("核准編號", "").strip()
        place = fields.get("設置地址", "").strip()
        if not number.isdigit() or number in self.rows or not place or not fields.get("核准年限"):
            raise ValueError("Incomplete or duplicate New Taipei map permit")
        self.rows[number] = {"placement": place, "term": fields["核准年限"].strip(), "pin": self.pin}
        self.lines = None


def roster_records(text):
    areas = set()
    permits = defaultdict(list)
    ambiguous = []
    for line in text.splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)\s+(\S+區)\s+(.*)", line)
        if not m:
            if line.strip() and "清冊" not in line and not ("地址" in line and "編號" in line):
                # A wrapped row or a changed layout needs the editor's copy for interpretation.
                ambiguous.append(line.strip())
            continue
        _, number, district, tail = m.groups()
        areas.add(district)
        village = re.match(r"[^\s里]+里\s*(.*)", tail)
        if not village:
            ambiguous.append(line.strip())
            continue
        fields = re.split(r"\s{2,}", village[1].strip())
        if len(fields) > 1:
            address = "".join(fields[:-1])
        else:
            boundary = re.search(r"社團法人|財團法人", fields[0])
            if not boundary:
                ambiguous.append(line.strip())
                continue
            address = fields[0][:boundary.start()].strip()
        if not address:
            ambiguous.append(line.strip())
            continue
        permits[number].append(district + address)
    if len(areas) != 1 or not permits:
        raise ValueError("Expected one district and at least one placement in each roster")
    return areas.pop(), permits, ambiguous


def layout_text(path):
    if path.suffix.lower() == ".txt":
        return path.read_text(encoding="utf-8-sig")
    try:
        from pypdf import PdfReader
    except ImportError as error:
        raise ValueError("Supply layout-preserving UTF-8 .txt copies or install pypdf for PDF inputs") from error
    return "\n".join(page.extract_text(extraction_mode="layout") for page in PdfReader(path).pages)


def compare(map_file, roster_dir, snapshot):
    html = map_file.read_bytes()
    table = PermitTable()
    table.feed(html.decode("utf-8-sig"))
    if not table.rows or table.lines is not None:
        raise ValueError("No complete New Taipei permit table found")
    rosters = defaultdict(list)
    seen = set()
    sources = {}
    uncertain = {}
    # Editors can provide layout text beside its source PDF; use the explicit text once.
    inputs = {p.stem: p for p in sorted(roster_dir.glob("*.pdf"))}
    inputs.update({p.stem: p for p in sorted(roster_dir.glob("*.txt"))})
    for path in inputs.values():
        district, rows, unparsed = roster_records(layout_text(path))
        if district in seen:
            raise ValueError(f"More than one roster supplied for {district}")
        seen.add(district)
        sources[district] = {"file": path.name, "sha256": digest(path.read_bytes())}
        for number, locations in rows.items():
            rosters[number].extend(locations)
        if unparsed:
            uncertain[district] = unparsed
    if not seen:
        raise ValueError("No district roster PDFs or layout text supplied")

    def agreement(number):
        mapped = table.rows.get(number)
        locations = rosters.get(number, [])
        if not mapped:
            return "roster_only"
        if not locations:
            return "map_only"
        if len(locations) != 1:
            return "ambiguous_permit"
        return "same_placement" if normalized(mapped["placement"]) == normalized(locations[0]) else "different_placement"

    published = {r["permit"]: r for r in snapshot["records"]}
    ids = set(table.rows) | set(rosters)
    counts = Counter(agreement(n) for n in ids)
    outstanding = {}
    candidates = {}
    confirmed = 0
    for number, row in published.items():
        placement = normalized(row["district"] + row["addr"])
        mapped = table.rows.get(number, {})
        matches_map = normalized(mapped.get("placement", "")) == placement
        matches_roster = any(normalized(a) == placement for a in rosters.get(number, []))
        pin_matches = None
        if row["lat"] is not None:
            try:
                pair = [float(x) for x in (mapped.get("pin") or "").split(",")]
            except ValueError:
                pair = []
            pin_matches = len(pair) == 2 and all(abs(x-y) < 0.000001 for x,y in zip(pair, (row["lat"],row["lon"])))
        if matches_map and matches_roster and len(rosters[number]) == 1 and pin_matches is not False:
            confirmed += 1
        else:
            outstanding[number] = {"id": row["id"], "published": row["district"] + row["addr"],
                                   "map": mapped.get("placement"), "roster": rosters.get(number, []),
                                   "published_pin_matches_map": pin_matches}
    for number in sorted(ids - published.keys()):
        if agreement(number) == "same_placement":
            candidates[number] = {"placement": table.rows[number]["placement"], "published_permit_term": table.rows[number]["term"]}
    return {"map_sha256": digest(html), "map_permits": len(table.rows), "rosters": sources,
            "roster_rows": sum(map(len, rosters.values())), "agreements": dict(counts),
            "ambiguous_roster_permits": {num: sites for num, sites in rosters.items() if len(sites) > 1},
            "missing_published_districts": sorted({r["district"] for r in published.values()} - seen),
            "unparsed_roster_lines": uncertain, "published": len(published), "corroborated": confirmed,
            "review_published": outstanding, "additional_exact_placements": candidates}


def main():
    import argparse
    from pathlib import Path
    from weekly_io import ROOT, json_bytes, read_json, write

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("map", type=Path, help="Saved unfiltered bureau permit table HTML")
    parser.add_argument("rosters", type=Path, help="Saved district PDFs or UTF-8 layout text")
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    result = compare(args.map, args.rosters, read_json(ROOT / "data/snapshots/new-taipei-clothing-bins.json"))
    write(args.report, json_bytes(result))
    print(f"{result['corroborated']} published placements corroborated, "
          f"{len(result['review_published'])} published placements need review.")


if __name__ == "__main__":
    main()
