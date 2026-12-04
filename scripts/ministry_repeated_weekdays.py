"""Check a complete repeated-number Ministry timetable against a separate stop-card diagram."""

import argparse
from collections import Counter
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re
from urllib.parse import urljoin

from capture_ministry_routes import Pager
from ministry_route_weekdays import normalize_place, schedule
from ministry_stop_cards import ID, ROOT, ROUTE, TIME, load_card_edition, route_identity

FILENAME = "collection-route-repeated-weekdays.json"


class PublishedTimetable(schedule.RouteTable):
    def __init__(self):
        super().__init__()
        self.timetable_ids = set()

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag == "a":
            href = dict(attrs).get("href") or ""
            dbid = route_identity(urljoin(ROUTE, href))
            if dbid:
                self.timetable_ids.add(dbid)


def certified_page(raw, dbid, checked, diagram):
    table = PublishedTimetable()
    html = raw.decode("utf-8-sig")
    table.feed(html)
    table.close()
    pager = Pager(dbid)
    pager.feed(html)
    pager.close()
    if not diagram or not diagram.get("repeated_numbers") or diagram.get("unavailable"):
        raise ValueError("A checked diagram with separately identifiable repeated numbers is required")
    observed = date.fromisoformat(checked)
    if observed.isoformat() != checked:
        raise ValueError("The timetable observation must use YYYY-MM-DD")
    if abs((observed - date.fromisoformat(diagram["checked"])).days) > 1:
        raise ValueError("The two publications must be observed on the same or adjacent Taiwan dates")
    fields = {"縣市別": "area", "鄉鎮市區": "district", "清運路線序號": "code", "清運路線名稱": "label"}
    if (
        table.dbids != {dbid}
        or table.timetable_ids != {dbid}
        or any(
            k not in table.metadata or normalize_place(table.metadata[k]) != normalize_place(diagram[v])
            for k, v in fields.items()
        )
        or (table.current_page, table.last_page) != (1, 1)
        or set(pager.links) - {1}
        or table.rows.count(schedule.COLUMNS) != 1
    ):
        raise ValueError("The route identity and complete single-page timetable must agree")
    sites = {(seq, addr, clock): card for seq, addr, clock, card in diagram["stops"]}
    if len(sites) != len(diagram["stops"]) or len(set(sites.values())) != len(sites):
        raise ValueError("The diagram must uniquely identify every named, numbered and timed card")
    observations = {}
    for cells in table.rows[table.rows.index(schedule.COLUMNS) + 1 :]:
        if len(cells) != 6:
            raise ValueError("Missing a published material weekday column")
        number, address, clock, *flags = cells
        if not re.fullmatch("[1-9][0-9]*", number) or not TIME.fullmatch(clock) or not all(flags):
            raise ValueError("Missing a printed stop number, clock or weekday")
        key = int(number), address, clock.zfill(5)
        if key not in sites or key in observations:
            raise ValueError("A printed number, complete address and clock must uniquely match a diagram card")
        observations[key] = [sites[key], *key, *map(schedule.weekdays, flags)]
    repeats = sorted(n for n, count in Counter(seq for seq, addr, clock in observations).items() if count > 1)
    if observations.keys() != sites.keys() or repeats != diagram["repeated_numbers"]:
        raise ValueError("The publications must agree on the complete set of cards and repeated numbers")
    return dict(
        district=diagram["district"],
        code=diagram["code"],
        label=diagram["label"],
        checked=checked,
        sha256=sha256(raw).hexdigest(),
        diagram_sha256=diagram["sha256"],
        diagram_checked=diagram["checked"],
        cards=list(observations.values()),
    )


def load_certified_tables(data, diagrams):
    path = data / FILENAME
    if not path.exists():
        return {}
    edition = json.loads(path.read_text())
    if edition["version"] != 1:
        raise ValueError("Unknown repeated-number material review format")
    result = {}
    for dbid, r in edition["routes"].items():
        diagram = diagrams.get(dbid)
        if (
            not diagram
            or not diagram.get("repeated_numbers")
            or diagram["sha256"] != r["diagram_sha256"]
            or [r["district"], r["code"], r["label"]] != [diagram["district"], diagram["code"], diagram["label"]]
        ):
            continue
        active = {tuple(site[:3]): site[3] for site in diagram["stops"]}
        required = {tuple(row[1:4]): row[0] for row in r["cards"]}
        if (
            len(required) != len(r["cards"])
            or required != active
            or not all(ID.fullmatch(c) for c in required.values())
        ):
            raise ValueError(f"Staged weekdays disagree with the official card IDs on {dbid}")
        result[dbid] = dict(
            district=r["district"],
            code=r["code"],
            label=r["label"],
            checked=r["checked"],
            rows=[row[1:] for row in r["cards"]],
            required_cards=required,
        )
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--page",
        action="append",
        nargs=3,
        metavar=("DBID", "YYYY-MM-DD", "HTML"),
        help="Add a specifically dated and locally archived Ministry timetable",
    )
    parser.add_argument("--capture", type=Path, help="Reconcile newly quarantined timetable receipts")
    parser.add_argument("--output", type=Path, default=ROOT / "data" / FILENAME)
    args = parser.parse_args()
    if not (args.page or args.capture):
        parser.error("Supply a local --page or --capture archive")
    data = ROOT / "data"
    directory = json.loads((data / "collection-route-directory.json").read_text())
    diagrams = load_card_edition(data, directory)["routes"]
    edition = json.loads(args.output.read_text()) if args.output.exists() else {"version": 1, "routes": {}}
    if edition.get("version") != 1:
        raise ValueError("Unknown repeated-number material review format")
    routes = edition["routes"]
    for dbid, checked, filename in args.page or []:
        if dbid in routes and checked < routes[dbid]["checked"]:
            raise ValueError("Refusing to replace a newer timetable with an older observation")
        routes[dbid] = certified_page(Path(filename).read_bytes(), dbid, checked, diagrams.get(dbid))
    if args.capture:
        review = args.capture / "review.json"
        entries = json.loads(review.read_text()) if review.exists() else {}
        # A later ordinary table, including an explicitly empty page, replaces
        # an earlier exception even when the newer release has no material rows.
        for dbid in list(routes):
            if dbid in entries:
                continue
            accepted = (args.capture / "receipts" / dbid).glob("*.json")
            if any(json.loads(p.read_text())["checked"] >= routes[dbid]["checked"] for p in accepted):
                del routes[dbid]
        for dbid, rec in entries.items():
            checked = (rec.get("received") or rec.get("checked", ""))[:10]
            if checked < routes.get(dbid, {}).get("checked", ""):
                continue
            if rec.get("reason") != "repeated_stop_number":
                if dbid in routes and rec.get("withdraw"):
                    del routes[dbid]
                continue
            digest = rec["sha256"]
            if not re.fullmatch("[0-9a-f]{64}", digest):
                raise ValueError("Invalid timetable receipt digest")
            raw = (args.capture / "html" / (digest + ".html")).read_bytes()
            if sha256(raw).hexdigest() != digest:
                raise ValueError("Captured timetable differs from its receipt")
            try:
                routes[dbid] = certified_page(raw, dbid, checked, diagrams.get(dbid))
            except ValueError as error:
                routes.pop(dbid, None)
                print(f"Withheld {dbid}: {error}")
    draft = args.output.with_suffix(".part")
    draft.write_text(json.dumps(edition, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    draft.replace(args.output)
    print(f"Certified {sum(len(r['cards']) for r in routes.values())} card weekdays on {len(routes)} routes.")


if __name__ == "__main__":
    main()
