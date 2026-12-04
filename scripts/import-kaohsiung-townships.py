"""Review local Ministry route HTML, Taoyuan's workbook and Maolin's published route windows.

Supply E84620001.html through E84620003.html, E84920002.html through E84920004.html,
taoyuan.xlsx and maolin.html in the input folder. This importer never contacts a website.
"""
import argparse
from collections import Counter
from datetime import date
import fcntl
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import runpy
import tempfile
import unicodedata
from taoyuan_workbook import retain_ids, workbook_rows, workbook_scope

ROOT = Path(__file__).resolve().parents[1]
MINISTRY = runpy.run_path(str(ROOT / "scripts/import-reviewed-routes.py"))
CODES = {
    "E84620001": "6111474915", "E84620002": "6091474927", "E84620003": "6971474939",
    "E84920002": "6351474991", "E84920003": "6231475008", "E84920004": "6111475010",
}
TAOYUAN = "https://tauyuan.kcg.gov.tw/News_Content.aspx?n=7798FAE536E46054&s=92311934BB33DB9E&sms=6AA55A85D10DF9F8"
WORKBOOK = "https://orgws.kcg.gov.tw/001/KcgOrgUploadFiles/292/relfile/67308/504884/914d7ddd-8b6d-4b73-899b-1e6c61e21486.xlsx"
MAOLIN = "https://maolin.kcg.gov.tw/Content_List.aspx?n=94B7354EE1023163"
# A bare lane number and three surnames lack an identifiable resident location.
# Namasia's Monday route also services institutions directly. Their on-site
# household drop-off access is unconfirmed. The first visit of each run is a depot.
EXCLUDE = {
    "E84620002": {"241巷", "林家", "劉家", "黃家"},
    "E84920002": {"自資收站出發"},
    "E84920003": {"自資收站出發", "民權國小", "衛生所", "那瑪夏國中", "民生國小", "區公所"},
    "E84920004": {"回收場"},
}


def digest(content):
    return sha256(content).hexdigest()


def edition(path, url, publisher, license_name, terms):
    return dict(url=url, publisher=publisher, license=license_name, license_url=terms,
                sha256=digest(path.read_bytes()))


def ministry(folder, records, sources):
    for code, dbid in CODES.items():
        file = folder / (code + ".html")
        url = f"https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?dbid={dbid}&ddsPageID=LINEINFO"
        rows, pages, complete = MINISTRY["reviewed_page"]({"area": "高雄市"}, code, url, file.read_bytes(), 1)
        exclude = EXCLUDE.get(code, set())
        if not complete or pages != 1 or not exclude.issubset({r["addr"] for r in rows}):
            raise ValueError(f"Recheck the route scope, exclusions and pagination on {code}")
        shanlin = code.startswith("E846")
        district = "杉林區" if shanlin else "那瑪夏區"
        for row in rows:
            if row["district"] != district:
                raise ValueError(f"Unexpected district on {code}")
            if row["addr"] in exclude:
                continue
            row["source_sequence"] = row["sequence"]
            row["reviewed_source"] = code
            # The Shanlin tables reverse time within their printed sequence.
            # Expose visit times without implying one progressing trip.
            if shanlin:
                row["route_order_known"] = False
            else:
                row["route_complete"] = False
                row["visit_kind"] = "locality"
            records.append(row)
        sources[code] = edition(file, url, "環境部環境管理署、地方清潔隊", "CC BY 4.0",
                                "https://creativecommons.org/licenses/by/4.0/")


def taoyuan(folder, records, sources):
    file = folder / "taoyuan.xlsx"
    cells = list(workbook_rows(file))
    sheet = iter(cells)
    title, header = next(sheet, {}), next(sheet, {})
    if title.get("B") != "高雄市桃源區清潔隊垃圾車、資源回收車清運時間表":
        raise ValueError(f"Review Taoyuan workbook material scope or title: {title}")
    expected = dict(zip("ABCDEFGH", ["行政區", "里別", "清運點", "清運方式", "週一最早抵達", "週三最早抵達", "週五最早抵達", "備註"]))
    if header != expected:
        changed = {col: [expected.get(col), header.get(col)] for col in sorted(header.keys() | expected.keys())
                   if header.get(col) != expected.get(col)}
        raise ValueError(f"Taoyuan workbook columns changed (old, new): {changed}")
    for sequence, row in enumerate(sheet, start=1):
        if row.get("A") != "桃源區" or not row.get("B") or not row.get("C") or row.get("D") not in ("定點", "沿街"):
            raise ValueError(f"Unexpected Taoyuan entry at {sequence}")
        visits = {}
        for column, day in zip("EFG", [1, 3, 5]):
            if value := row.get(column):
                clock = unicodedata.normalize("NFKC", value).strip().zfill(5)
                if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", clock):
                    raise ValueError(f"Invalid Taoyuan earliest time at {sequence}")
                visits.setdefault(clock, []).append(day)
        if not visits:
            raise ValueError(f"Missing Taoyuan weekdays at {sequence}")
        for at, days in visits.items():
            # A locality/address pair distinguishes repeated descriptions between villages.
            identity = digest("\x1f".join([row["B"], row["C"], at]).encode())[:20]
            records.append(dict(id="khty-" + identity, district="桃源區", village=row["B"], addr=row["C"],
                                route_id="kaohsiung-taoyuan-office", route="桃源區清潔隊", sequence=sequence,
                                route_order_known=False, visit_kind="curbside" if row["D"] == "沿街" else "fixed",
                                time_basis="earliest", time=at, days=dict(garbage=days, recycling=days, food=[]),
                                lat=None, lon=None, reviewed_source="taoyuan-office", source_url=TAOYUAN))
    sources["taoyuan-office"] = edition(file, TAOYUAN, "高雄市桃源區公所清潔隊", "Government website open data declaration",
                                       "https://tauyuan.kcg.gov.tw/cp.aspx?n=9F80004C25756E04")
    sources["taoyuan-office"]["resource"] = WORKBOOK
    sources["taoyuan-office"]["workbook_scope"] = workbook_scope(cells, file)


class PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def maolin(folder, records, sources):
    file = folder / "maolin.html"
    html = PageText()
    html.feed(file.read_text(encoding="utf-8-sig"))
    text = "".join("".join(html.parts).split())
    itinerary = "茂林代表會--茂林國中--高132線道茂林線--多納部落--萬山部落--茂林部落--情人谷--觀光大門"
    if itinerary not in text or "本區清潔隊垃圾清運及資源回收時間" not in text:
        raise ValueError("Review Maolin's itinerary and service scope")
    for season, wording, months, start, end in [
        ("summer", "4月至10月：星期一、三、五下午4點至7點", list(range(4, 11)), "16:00", "19:00"),
        ("winter", "11月至隔年3月：星期一、三、五下午3點至6點", [1, 2, 3, 11, 12], "15:00", "18:00"),
    ]:
        if wording not in text:
            raise ValueError(f"Review Maolin's {season} schedule")
        records.append(dict(id=f"khml-{season}", district="茂林區", addr=itinerary.replace("--", " → "),
                            route_id="kaohsiung-maolin-office", route="茂林區清潔隊", sequence=1, route_order_known=False,
                            time=start, end_time=end, service_months=months, time_basis="route_window",
                            visit_kind="segment", days=dict(garbage=[1, 3, 5], recycling=[1, 3, 5], food=[]),
                            lat=None, lon=None, reviewed_source="maolin-office", source_url=MAOLIN))
    sources["maolin-office"] = edition(file, MAOLIN, "高雄市茂林區公所清潔隊", "Government website open data declaration",
                                        "https://maolin.kcg.gov.tw/cp.aspx?n=33357FC971DDC0E6&s=CF76F820FBE0FCCC&sms=A5D817F75004B032")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--reviewed", required=True, type=date.fromisoformat)
    parser.add_argument("--taoyuan-resource", help="Official XLSX URL if the district notice changed its attachment")
    args = parser.parse_args()
    if args.taoyuan_resource and not re.fullmatch(r"https://orgws\.kcg\.gov\.tw/[^?#]+\.xlsx", args.taoyuan_resource, re.I):
        parser.error("--taoyuan-resource must be the official Kaohsiung XLSX attachment")
    records, sources = [], {}
    for read in [ministry, taoyuan, maolin]:
        read(args.folder, records, sources)
    if len({r["id"] for r in records}) != len(records):
        raise ValueError("Repeated municipal visit identity")
    counts = Counter(r["reviewed_source"] for r in records)
    for name, source in sources.items():
        source.update(count=counts[name], reviewed=args.reviewed.isoformat())
    snapshot = ROOT / "data/snapshots/kaohsiung-gushan-stop-schedule.json"
    out = ROOT / "data/reviewed-stops/kaohsiung.json"
    out.parent.mkdir(exist_ok=True)
    (ROOT / "target").mkdir(exist_ok=True)
    with (ROOT / "target/weekly-refresh.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if out.exists():
            prior = json.loads(out.read_text())
            retain_ids([r for r in prior["records"] if r["reviewed_source"] == "taoyuan-office"],
                       [r for r in records if r["reviewed_source"] == "taoyuan-office"])
            if len({r["id"] for r in records}) != len(records):
                raise ValueError("Reused district visit ID is ambiguous")
            prior_edition = prior["sources"]["taoyuan-office"]
            sources["taoyuan-office"]["resource"] = prior_edition["resource"]
        if args.taoyuan_resource:
            sources["taoyuan-office"]["resource"] = args.taoyuan_resource
        original = json.loads(snapshot.read_text())
        city = [r for r in original.pop("records") if "reviewed_source" not in r]
        if not city or {r["id"] for r in city} & {r["id"] for r in records}:
            raise ValueError("City timetable missing or visit identities overlap")
        original["reviewed_sources"] = sources
        for path, meta, rows in [(out, {"sources": sources}, records), (snapshot, original, city + records)]:
            header = json.dumps(meta, ensure_ascii=False, sort_keys=True, indent=2)[:-2]
            lines = [json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                     for row in sorted(rows, key=lambda r: r["id"])]
            body = header + ',\n  "records": [\n    ' + ',\n    '.join(lines) + '\n  ]\n}\n'
            with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as draft:
                draft.write(body)
            draft_path = Path(draft.name)
            draft_path.chmod(0o644)
            draft_path.replace(path)
    print(dict(counts))


if __name__ == "__main__":
    main()
