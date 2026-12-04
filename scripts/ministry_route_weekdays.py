"""Read published material weekdays from locally saved Ministry LINEINFO tables.

A manifest lists objects with file (relative to the manifest or absolute) and
checked (the original editorial observation date). No network requests are made.
Rebuilding replaces the entire set of area tables, including empty areas.
"""
import argparse
from collections import Counter, defaultdict
from datetime import date
from hashlib import sha256
from importlib import import_module
import json
import re
from pathlib import Path
import tomllib

from ministry_stop_cards import ROUTE

schedule = import_module("import-reviewed-routes")
ROOT = Path(__file__).resolve().parents[1]
STREAMS = ("general", "food", "recycling")


def normalize_place(name):
    return name.replace("台", "臺")


def identify_directory(directory, areas):
    index = {}
    for area, entries in directory["areas"].items():
        for district, _, code, name, dbid, *_ in entries:
            if dbid in index:
                raise ValueError(f"Repeated Ministry directory route {dbid}")
            index[dbid] = (area, areas[area], district, code, name)
    return index


def read_page(content, index, checked):
    if date.fromisoformat(checked).isoformat() != checked:
        raise ValueError("The review day must use YYYY-MM-DD")
    table = schedule.RouteTable()
    table.feed(content.decode("utf-8-sig"))
    if len(table.dbids) != 1 or table.rows.count(schedule.COLUMNS) != 1:
        raise ValueError("Expected one Ministry route and its material weekday table")
    dbid, = table.dbids
    if dbid not in index:
        raise ValueError(f"Route {dbid} is outside the current Ministry directory")
    area, county, district, code, label = index[dbid]
    meta = table.metadata
    if (normalize_place(meta.get("縣市別", "")) != normalize_place(county)
            or normalize_place(meta.get("鄉鎮市區", "")) != normalize_place(district)
            or meta.get("清運路線序號") != code or meta.get("清運路線名稱") != label):
        raise ValueError(f"County, district, code or name differs on Ministry route {dbid}")
    url = f"{ROUTE}?ddsPageID=LINEINFO&dbid={dbid}"
    visits, total, _ = schedule.reviewed_page({"area":county}, code, url, content, table.current_page)
    rows = []
    for visit in visits:
        if (visit.get("visit_kind") == "segment" or visit["addr"].strip() in ("無", "-")
                or re.search(r"清潔隊.{0,5}(?:出發|發車)|(?:出發|發車).{0,5}清潔隊", visit["addr"])):
            continue
        days = visit["days"]
        rows.append([visit["sequence"], visit["addr"], visit["time"], days["garbage"], days["food"], days["recycling"]])
    result = dict(checked=checked, sha256=sha256(content).hexdigest(), total=total, rows=rows)
    if not table.rows[table.rows.index(schedule.COLUMNS) + 1:]:
        result["empty_timetable"] = True
    return dbid, table.current_page, result


def assemble(pages, index):
    """Keep the latest observed route edition, including only pages actually saved for it."""
    result = defaultdict(dict)
    for dbid, candidates in pages.items():
        newest = max(p["checked"] for _, p in candidates)
        edition = {}
        for number, page in candidates:
            if page["checked"] != newest:
                continue
            if number in edition:
                prior = edition[number]
                if prior["rows"] != page["rows"] or prior["total"] != page["total"]:
                    raise ValueError(f"Conflicting same-day Ministry page {dbid}/{number}")
                if prior["sha256"] <= page["sha256"]:
                    continue
            edition[number] = page
        totals = {p["total"] for p in edition.values()}
        if len(totals) != 1 or min(edition) < 1 or max(edition) > max(totals):
            raise ValueError(f"Ministry pagination changed for {dbid}")
        rows = [r for i in sorted(edition) for r in edition[i]["rows"]]
        if len({r[0] for r in rows}) != len(rows):
            raise ValueError(f"Repeated stop ordinal across Ministry table pages in {dbid}")
        if rows:
            area, _, district, code, label = index[dbid]
            result[area][dbid] = dict(district=district, code=code, label=label, checked=newest,
                                      total_pages=max(totals), pages={str(i):p["sha256"] for i, p in sorted(edition.items())},
                                      rows=sorted(rows))
    return result


def load_weekday_tables(data_dir, area):
    path = Path(data_dir) / "collection-route-weekdays" / (area + ".json")
    if not path.exists():
        return {}
    doc = json.loads(path.read_text())
    if doc["area"] != area or doc["version"] != 1:
        raise ValueError(f"Unexpected Ministry weekday edition in {path.name}")
    return doc["routes"]


def material_source_counts(entries, ordinary, certificates):
    """Count verified published rows before applying resident-stop and local timetable precedence."""
    directory = {row[4]:row for row in entries}
    if ordinary.keys() - directory.keys():
        raise ValueError("Material timetable outside the municipal directory")
    complete = partial = printed = 0
    for dbid, table in ordinary.items():
        entry = directory[dbid]
        if [table["district"], table["code"], table["label"]] != [entry[0], entry[2], entry[3]]:
            raise ValueError("Material timetable identity differs from the directory for " + dbid)
        if not table["rows"] or dbid in certificates:
            continue
        pages, total = table["pages"], table["total_pages"]
        if (type(total) is not int or total < 1 or not pages
                or any(not k.isascii() or not k.isdecimal() or str(int(k)) != k or not 1 <= int(k) <= total
                       or not re.fullmatch(r"[0-9a-f]{64}", digest) for k, digest in pages.items())):
            raise ValueError("Invalid material timetable page evidence for " + dbid)
        if len(pages) == total:
            complete += 1
        else:
            partial += 1
        printed += len(table["rows"])
    selected = [certificates[dbid] for dbid in directory.keys() & certificates.keys()]
    return dict(ordinary_routes=complete + partial, complete_ordinary_routes=complete,
                partial_ordinary_routes=partial, printed_ordinary_rows=printed,
                certified_repeated_routes=len(selected), certified_repeated_cards=sum(len(t["rows"]) for t in selected))


def attach_weekdays(entries, tables, visits=()):
    """Enrich exact current diagram rows, letting qualified local and individual evidence win."""
    local = {v["id"]:v for v in visits}
    count = 0
    for entry in entries:
        district, _, code, label, dbid = entry[:5]
        table = tables.get(dbid)
        if not table or len(entry) < 7 or [district, code, label] != [table["district"], table["code"], table["label"]]:
            continue
        rows = {(seq, addr, at):dict(zip(STREAMS, flags)) for seq, addr, at, *flags in table["rows"]}
        identities = Counter(tuple(s[:3]) for s in entry[6])
        for stop in entry[6]:
            key = tuple(stop[:3])
            flags = rows.get(key)
            required = table.get("required_cards")
            if not flags or identities[key] != 1 or (required is not None and required.get(key) != stop[3]):
                continue
            info = stop[4] if len(stop) > 4 else {}
            if info.get("prefer_local") or "variants" in info or "materials" in info:
                continue
            if "local" in info:
                v = local.get(info["local"])
                if (not v or v.get("time_basis") or v.get("days_correction") or
                        [v.get("days", {}).get(k) for k in ("garbage", "food", "recycling")] != list(flags.values())):
                    continue
            if len(stop) == 4:
                stop.append(info)
            info["material_days"] = dict(source=f"{ROUTE}?ddsPageID=LINEINFO&dbid={dbid}",
                                         checked=table["checked"], days=flags)
            count += 1
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    data = ROOT / "data"
    directory = json.loads((data / "collection-route-directory.json").read_text())
    areas = tomllib.loads((data / "areas.toml").read_text())["area"]
    index = identify_directory(directory, {a["id"]:a["name_zh"] for a in areas})
    pages = defaultdict(list)
    for item in json.loads(args.manifest.read_text()):
        raw = (args.manifest.parent / item["file"]).read_bytes()
        dbid, number, page = read_page(raw, index, item["checked"])
        pages[dbid].append((number, page))
    result = assemble(pages, index)
    args.output.mkdir(parents=True, exist_ok=True)
    for area in sorted(directory["areas"]):
        tables = result.get(area, {})
        lines = [json.dumps(dbid) + ":" + json.dumps(r, ensure_ascii=False, separators=(",", ":"))
                 for dbid, r in sorted(tables.items())]
        body = '{"version":1,"area":' + json.dumps(area) + ',"routes":{\n' + ',\n'.join(lines) + '\n}}\n'
        (args.output / (area + ".json")).write_text(body)
    print(f"Wrote weekday observations for {sum(map(len, result.values()))} routes in {len(result)} areas.")


if __name__ == "__main__":
    main()
