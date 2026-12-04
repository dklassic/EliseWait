"""Stage Ministry resident route timetables or diagrams. Only the fetch command uses the network."""

import argparse
from collections import Counter, defaultdict, deque
from contextlib import contextmanager
from datetime import datetime
from email.utils import parsedate_to_datetime
import fcntl
from hashlib import sha256
from html.parser import HTMLParser
import http.client
import json
import os
import re
from pathlib import Path
import time
import tomllib
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

from ministry_stop_cards import reviewed as reviewed_diagram
from ministry_route_weekdays import (
    ROOT,
    ROUTE,
    identify_directory,
    load_weekday_tables,
    normalize_place,
    read_page,
    schedule,
)

HOST = "hwms.moenv.gov.tw"
PATH = urlsplit(ROUTE).path
INTERVAL = 1.8
LIMIT_BYTES = 2_000_000
TAIWAN = ZoneInfo("Asia/Taipei")


def timestamp():
    return datetime.now(TAIWAN).isoformat(timespec="seconds")


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    draft = path.with_suffix(path.suffix + ".part")
    draft.write_bytes(data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False, indent=2).encode())
    os.replace(draft, path)


@contextmanager
def locked(path, nonblocking=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | (fcntl.LOCK_NB if nonblocking else 0))
        yield


class PublicRouteForm(schedule.RouteTable):
    """Record the paired public page links that identify an otherwise blank Ministry route form."""

    def __init__(self):
        super().__init__()
        self.publications = set()

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag != "a":
            return
        link = urlsplit(dict(attrs).get("href") or "")
        query = parse_qs(link.query, keep_blank_values=True)
        if (
            link.scheme == "https"
            and link.netloc == HOST
            and link.path == PATH
            and not link.fragment
            and set(query) == {"ddsPageID", "dbid"}
            and len(query["dbid"]) == 1
            and query["ddsPageID"] in (["LINEINFO"], ["LINEPIC"])
        ):
            self.publications.add((query["ddsPageID"][0], query["dbid"][0]))

    def blank_record(self, dbid):
        fields = ("縣市別", "鄉鎮市區", "清運路線序號", "清運路線名稱", "清運方式", "清運車輛車號")
        return (
            self.publications == {("LINEINFO", dbid), ("LINEPIC", dbid)}
            and all(self.metadata.get(k) == "" for k in fields)
            and self.rows in ([], [schedule.COLUMNS])
        )


class Pager(HTMLParser):
    def __init__(self, dbid):
        super().__init__()
        self.dbid = dbid
        self.links = {}

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag != "a" or "page-link" not in (a.get("class") or "").split():
            return
        target = urlsplit(a.get("href") or "")
        q = parse_qs(target.query, keep_blank_values=True)
        if (
            target.scheme not in ("", "https")
            or target.netloc not in ("", HOST)
            or target.path != PATH
            or target.fragment
            or set(q) != {"ddsPageID", "dbid", "p"}
            or q["ddsPageID"] != ["LINEINFO"]
            or q["dbid"] != [self.dbid]
            or len(q["p"]) != 1
            or not q["p"][0].isascii()
            or not q["p"][0].isdecimal()
            or not 1 <= int(q["p"][0]) <= 10000
        ):
            raise ValueError("Unexpected Ministry timetable pager destination")
        number = int(q["p"][0])
        self.links[number] = "https://" + HOST + target.path + "?" + target.query


def describe(raw, index, checked, expected=None, kind="timetable"):
    if kind == "diagram":
        dbid, number = expected
        if number != 1:
            raise ValueError("A route diagram has a single public page")
        _, area, district, code, label = index[dbid]
        r = reviewed_diagram(raw, area, [district, "", code, label, dbid])
        return dict(id=dbid, page=1, total=1, links={}, checked=checked, sha256=r["sha256"])
    dbid, number, page = read_page(raw, index, checked)
    if expected is not None and (dbid, number) != expected:
        raise ValueError(f"Page returned {dbid}/{number} instead of {expected}")
    pager = Pager(dbid)
    pager.feed(raw.decode("utf-8-sig"))
    receipt = dict(
        id=dbid,
        page=number,
        total=max([page["total"], *pager.links]),
        links={str(n): v for n, v in sorted(pager.links.items())},
        sequences=[r[0] for r in page["rows"]],
        checked=checked,
        sha256=page["sha256"],
    )
    if page.get("empty_timetable"):
        receipt["empty_timetable"] = True
    return receipt


def route_url(dbid, kind="timetable"):
    publication = "LINEPIC" if kind == "diagram" else "LINEINFO"
    return f"{ROUTE}?ddsPageID={publication}&dbid={dbid}"


def save_page(archive, record, raw):
    h = record["sha256"]
    receipt_path = archive / "receipts" / record["id"] / f"{record['checked']}-{record['page']}.json"
    if receipt_path.exists():
        previous = json.loads(receipt_path.read_text())
        if previous["sha256"] != h:
            raise ValueError(f"Different published bytes already received for {receipt_path}")
        return
    content = archive / "html" / (h + ".html")
    if not content.exists():
        write(content, raw)
    if record.get("kind") == "diagram":
        write(archive / "html" / (record["id"] + ".html"), raw)
    write(receipt_path, record)


def accepted(archive, index, kind):
    records = defaultdict(dict)
    for path in sorted((archive / "receipts").glob("*/*.json")):
        r = json.loads(path.read_text())
        if not re.fullmatch(r"[0-9a-f]{64}", r["sha256"]):
            raise ValueError(f"Invalid content digest in {path}")
        raw = (archive / "html" / (r["sha256"] + ".html")).read_bytes()
        if r["id"] not in index:
            raise ValueError(f"Receipt route is outside the directory: {path}")
        expected = describe(raw, index, r["checked"], expected=(r["id"], r["page"]), kind=kind)
        for optional in ("sequences", "empty_timetable"):
            if optional in expected and optional not in r:
                r[optional] = expected[optional]
        if any(r[k] != v for k, v in expected.items()):
            raise ValueError(f"Receipt does not match its file or release directory: {path}")
        if kind == "diagram":
            visible = archive / "html" / (r["id"] + ".html")
            if not visible.exists() or sha256(visible.read_bytes()).hexdigest() != r["sha256"]:
                raise ValueError(f"Diagram import file differs from its receipt: {visible}")
        earlier = records[r["id"]].get(r["page"])
        if not earlier or r["checked"] >= earlier["checked"]:
            records[r["id"]][r["page"]] = r
    return records


def manifest(archive, records, kind):
    review_file = archive / "review.json"
    if review_file.exists():
        review = json.loads(review_file.read_text())
        records = {dbid: pages for dbid, pages in records.items() if not review.get(dbid, {}).get("withdraw")}
    if kind == "diagram":
        receipts = [
            dict(
                id=r["id"],
                saved=True,
                sha256=r["sha256"],
                received=r["received"],
                bytes=(archive / "html" / (r["id"] + ".html")).stat().st_size,
            )
            for _, pages in sorted(records.items())
            for r in pages.values()
        ]
        lines = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in receipts)
        write(archive / "receipts.jsonl", lines.encode())
        return
    items = [
        dict(file="html/" + r["sha256"] + ".html", checked=r["checked"])
        for _, pages in sorted(records.items())
        for _, r in sorted(pages.items())
    ]
    write(archive / "manifest.json", items)


def seed(archive, index, approved, input_path):
    selected = {
        (dbid, int(n), src["checked"], digest)
        for dbid, src in approved.items()
        for n, digest in src["pages"].items()
    }
    matched = set()
    for item in json.loads(input_path.read_text()):
        original = input_path.parent / item["file"]
        raw = original.read_bytes()
        r = describe(raw, index, item["checked"])
        key = (r["id"], r["page"], r["checked"], r["sha256"])
        if key not in selected or key in matched:
            continue
        r.update(
            source="reviewed_archive",
            original=original.name,
            url=route_url(r["id"]) if r["page"] == 1 else r["links"].get(str(r["page"])),
            imported=timestamp(),
        )
        save_page(archive, r, raw)
        matched.add(key)
    print(f"Authenticated {len(matched)} saved pages against {len(selected)} registered page digests.")


def seed_diagrams(archive, index, path):
    matched = set()
    for line in path.read_text().splitlines():
        original = json.loads(line)
        dbid = original["id"]
        if not original.get("saved") or dbid not in index:
            continue
        received = datetime.fromisoformat(original["received"])
        if received.utcoffset() is None:
            raise ValueError("Diagram receipt is missing its timezone")
        raw = (path.parent / "html" / (dbid + ".html")).read_bytes()
        r = describe(raw, index, received.astimezone(TAIWAN).date().isoformat(), (dbid, 1), "diagram")
        if r["sha256"] != original["sha256"]:
            raise ValueError(f"Reviewed diagram digest disagrees with {dbid}")
        r.update(
            kind="diagram",
            source="reviewed_archive",
            received=original["received"],
            url=route_url(dbid, "diagram"),
        )
        save_page(archive, r, raw)
        matched.add(dbid)
    print(f"Authenticated {len(matched)} saved Ministry diagrams.")


def active(pages):
    checked = max((r["checked"] for r in pages.values()), default=None)
    return {n: r for n, r in pages.items() if r["checked"] == checked}


def complete(pages):
    return bool(pages) and set(pages) == set(range(1, max(r["total"] for r in pages.values()) + 1))


def job(dbid, pages, today, kind="timetable"):
    latest = active(pages)
    if complete(latest):
        return None
    if not latest or 1 not in latest or latest[1]["checked"] != today:
        return 1, route_url(dbid, kind)
    links = {int(n): url for r in latest.values() for n, url in r["links"].items()}
    missing = sorted(n for n in links if n not in latest)
    if missing:
        n = missing[0]
        return n, links[n]
    raise ValueError(f"Missing page on {dbid} has no published pager link")


def route_order(directory, records, skipped, district_stage=False):
    """Visit the least-covered jurisdictions and districts first, balancing new routes within each."""
    towns = defaultdict(list)
    for area, entries in directory["areas"].items():
        for district, _, _, _, dbid, *_ in entries:
            towns[(area, district)].append(dbid)
    filled = {town: sum(complete(active(records.get(dbid, {}))) for dbid in ids) for town, ids in towns.items()}
    ranks = Counter()
    result = []
    for town, ids in towns.items():
        for dbid in ids:
            if dbid in skipped or complete(active(records.get(dbid, {}))):
                continue
            rank = filled[town] + ranks[town]
            ranks[town] += 1
            if not district_stage or rank == 0:
                result.append((rank, town, dbid))
    # Interleave municipalities within each coverage rank.
    groups = defaultdict(list)
    for rank, town, dbid in result:
        groups[(rank, town[0])].append(dbid)
    return [
        dbid
        for _, _, _, dbid in sorted(
            (rank, i, area, dbid) for (rank, area), group in groups.items() for i, dbid in enumerate(group)
        )
    ]


def retry_deadline(value, now):
    if value:
        if value.strip().isascii() and value.strip().isdecimal():
            return now + int(value.strip())
        try:
            return max(now, parsedate_to_datetime(value).timestamp())
        except (ValueError, TypeError, OverflowError):
            pass
    return now


def public_get(url):
    target = urlsplit(url)
    query = parse_qs(target.query, keep_blank_values=True)
    if (
        target.scheme != "https"
        or target.netloc != HOST
        or target.path != PATH
        or target.fragment
        or set(query) not in ({"ddsPageID", "dbid"}, {"ddsPageID", "dbid", "p"})
        or query["ddsPageID"] not in (["LINEINFO"], ["LINEPIC"])
        or len(query["dbid"]) != 1
        or not query["dbid"][0].isascii()
        or not query["dbid"][0].isdecimal()
        or (
            "p" in query
            and (
                len(query["p"]) != 1
                or not query["p"][0].isascii()
                or not query["p"][0].isdecimal()
                or query["ddsPageID"] != ["LINEINFO"]
            )
        )
    ):
        raise ValueError("Only published Ministry route pages and their timetable pager are allowed")
    conn = http.client.HTTPSConnection(HOST, timeout=30)
    try:
        conn.request(
            "GET",
            target.path + "?" + target.query,
            headers={
                "Accept": "text/html",
                "User-Agent": "EliseWait/1.0 (+https://github.com/dklassic/EliseWait)",
            },
        )
        response = conn.getresponse()
        raw = response.read(LIMIT_BYTES + 1) if response.status == 200 else b""
        if len(raw) > LIMIT_BYTES:
            raise ValueError("Oversize Ministry timetable")
        return (
            response.status,
            response.getheader("Content-Type", ""),
            response.getheader("Retry-After"),
            raw,
            response.getheader("Location"),
        )
    finally:
        conn.close()


def gated_get(gate, url, *, wait=False, getter=public_get, clock=time.time, sleep=time.sleep):
    """Every cooperating origin reader uses the same gate and adjacent lock file."""
    with locked(gate.with_suffix(gate.suffix + ".lock")):
        state = json.loads(gate.read_text()) if gate.exists() else {}
        now = clock()
        if state.get("retry_at", 0) > now:
            if not wait:
                raise RuntimeError(
                    "Publisher backoff active until "
                    + datetime.fromtimestamp(state["retry_at"], TAIWAN).isoformat()
                )
            sleep(state["retry_at"] - now)
            now = clock()
        sleep(max(0, state.get("next", 0) - now))
        next_start = clock() + INTERVAL
        write(gate, {"next": next_start})
        try:
            status, mime, retry, raw, location = getter(url)
        except (OSError, http.client.HTTPException):
            write(gate, {"next": clock() + INTERVAL, "retry_at": clock() + 60})
            raise
        now = clock()
        until = retry_deadline(retry, now)
        if status in (429, 503) or status >= 500:
            until = max(until, now + 60)
        write(gate, {"next": next_start, "retry_at": until})
        return status, mime, retry, raw, location


def summary(directory, records, skipped):
    known = [active(rows) for dbid, rows in records.items() if dbid not in skipped]
    count = sum(len(v) for v in directory["areas"].values())
    total_known = sum(max(r["total"] for r in p.values()) for p in known)
    pending = count - len(known) - len(skipped)
    partial = [p for p in known if not complete(p)]
    missing = sum(max(r["total"] for r in p.values()) - len(p) for p in partial)
    today = datetime.now(TAIWAN).date().isoformat()
    refresh = sum(len(p) for p in partial if next(iter(p.values()))["checked"] != today)
    estimated = (pending * total_known / len(known) if known else pending) + missing + refresh
    return dict(
        directory_routes=count,
        authenticated_pages=sum(map(len, known)),
        complete_routes=len(known) - len(partial),
        partial_routes=len(partial),
        missing_first_pages=pending,
        missing_pages_on_known_routes=missing,
        older_partial_pages_to_reread=refresh,
        lower_bound_pages=pending + missing + refresh,
        estimated_pages=round(estimated),
        estimated_minutes_at_minimum_spacing=round(estimated * INTERVAL / 60),
        district_stage_remaining=len(route_order(directory, records, skipped, True)),
        requires_review=len(skipped),
    )


def priority_order(directory, records, skipped, index, phase, priority_ids, failure_log=None):
    observed = list(priority_ids)
    if failure_log:
        for line in failure_log.read_text().splitlines():
            r = json.loads(line)
            if 300 <= (r.get("status") or 0) < 600:
                observed.append(r["id"])
    if any(dbid not in index for dbid in observed):
        raise ValueError("Priority route is outside this directory edition")
    first = [dbid for dbid in observed if dbid not in skipped and not complete(active(records.get(dbid, {})))]
    return list(dict.fromkeys(first + route_order(directory, records, skipped, phase == "districts")))


def capture(archive, index, records, skipped, args, order):
    count = 0
    try:
        pending = deque(order)
        while pending and count < args.limit:
            dbid = pending.popleft()
            try:
                selection = job(dbid, records.get(dbid, {}), datetime.now(TAIWAN).date().isoformat(), args.kind)
            except ValueError as exc:
                skipped[dbid] = {"error": str(exc), "checked": timestamp(), "withdraw": False}
                write(archive / "review.json", skipped)
                continue
            if selection is None:
                continue
            n, url = selection
            status, mime, retry, raw, location = gated_get(args.gate, url, wait=args.wait_retry)
            count += 1
            received = timestamp()
            with (archive / "requests.jsonl").open("a") as log:
                log.write(
                    json.dumps(
                        dict(
                            id=dbid,
                            page=n,
                            url=url,
                            status=status,
                            received=received,
                            retry_after=retry,
                            location=location,
                        )
                    )
                    + "\n"
                )
            if args.wait_retry and status in (429, 503):
                pending.appendleft(dbid)
                continue
            if retry or status in (401, 403, 429) or status >= 500:
                raise RuntimeError(f"Publisher returned {status}, Retry-After {retry!r}; capture paused")
            if 300 <= status < 400 or status in (404, 410):
                skipped[dbid] = {
                    "page": n,
                    "status": status,
                    "received": received,
                    "location": location,
                    "withdraw": n == 1,
                }
                write(archive / "review.json", skipped)
                continue
            if status != 200 or "text/html" not in mime.lower():
                raise RuntimeError(f"Unexpected response for {dbid}/{n}: {status} {mime}")
            try:
                r = describe(raw, index, received[:10], expected=(dbid, n), kind=args.kind)
                for previous in records.get(dbid, {}).values():
                    if previous["page"] == n or previous["checked"] != r["checked"]:
                        continue
                    if previous["total"] != r["total"]:
                        raise ValueError("Pagination changed across this route's pages")
                    repeated = set(previous.get("sequences", [])).intersection(r.get("sequences", []))
                    if repeated:
                        raise schedule.RepeatedStopNumber(
                            f"Repeated published numbers across pages: {sorted(repeated)}"
                        )
            except ValueError as exc:
                table = PublicRouteForm()
                table.feed(raw.decode("utf-8-sig", errors="replace"))
                _, area, district, code, label = index[dbid]
                expected = {"縣市別": area, "鄉鎮市區": district, "清運路線序號": code, "清運路線名稱": label}
                published = {name: table.metadata.get(name, "") for name in expected}
                if not table.dbids or not expected.keys() <= table.metadata.keys():
                    raise RuntimeError("Unrecognized public Ministry route page. Capture paused.") from exc
                if table.dbids != {dbid}:
                    raise RuntimeError(
                        f"Requested route {dbid} returned different IDs {sorted(table.dbids)}. Capture paused."
                    ) from exc
                blank = table.blank_record(dbid)
                if not blank and not all(published[k] for k in ("縣市別", "鄉鎮市區", "清運路線序號")):
                    raise RuntimeError("Unidentified Ministry route publication. Capture paused.") from exc
                differences = {
                    name: {"directory": value, "publication": published[name]}
                    for name, value in expected.items()
                    if normalize_place(published[name]) != normalize_place(value)
                }
                if blank:
                    reason = "blank_route_record"
                elif differences:
                    reason = "directory_identity_mismatch"
                elif isinstance(exc, schedule.RepeatedStopNumber):
                    reason = "repeated_stop_number"
                else:
                    reason = "unreconciled_publication"
                # A fully identified publication can contradict the directory. Keep the
                # evidence for this route while proceeding to the next registered route.
                digest = sha256(raw).hexdigest()
                write(archive / "html" / (digest + ".html"), raw)
                skipped[dbid] = dict(
                    page=n,
                    status=status,
                    error=str(exc),
                    reason=reason,
                    identity_differences=differences,
                    received=received,
                    sha256=digest,
                    withdraw=True,
                )
                write(archive / "review.json", skipped)
                continue
            r.update(kind=args.kind, source="public_get", url=url, received=received, status=status)
            save_page(archive, r, raw)
            records.setdefault(dbid, {})[n] = r
            if count % 25 == 0:
                manifest(archive, records, args.kind)
            if not complete(active(records[dbid])):
                pending.append(dbid)
    finally:
        manifest(archive, records, args.kind)
    print(f"Read {count} public {args.kind} pages.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("seed", "plan", "fetch", "manifest"))
    parser.add_argument("archive", type=Path)
    parser.add_argument("--kind", choices=("timetable", "diagram"), default="timetable")
    parser.add_argument(
        "--seed-manifest", type=Path, help="Timetable input manifest, or original diagram receipts.jsonl"
    )
    parser.add_argument("--priority-id", action="append", default=[])
    parser.add_argument(
        "--priority-failures", type=Path, help="Prioritize published route IDs missing the companion source"
    )
    parser.add_argument("--phase", choices=("districts", "all"), default="all")
    parser.add_argument(
        "--wait-retry",
        action="store_true",
        help="Wait for publisher Retry-After on 429 or 503, within the same request cap",
    )
    parser.add_argument("--limit", type=int)
    parser.add_argument("--gate", type=Path)
    args = parser.parse_args()
    if args.action == "fetch" and (args.limit is None or args.limit < 1 or not args.gate):
        parser.error("fetch requires a positive --limit and the shared --gate path")
    if args.action == "seed" and not args.seed_manifest:
        parser.error("seed requires --seed-manifest")
    data = ROOT / "data"
    raw = (data / "collection-route-directory.json").read_bytes()
    directory = json.loads(raw)
    areas = tomllib.loads((data / "areas.toml").read_text())["area"]
    index = identify_directory(directory, {a["id"]: a["name_zh"] for a in areas})
    archive = args.archive
    edition = dict(
        kind=args.kind,
        source=directory["source"],
        published=directory["published"],
        sha256=sha256(raw).hexdigest(),
    )
    with locked(archive / ".capture.lock", nonblocking=True):
        if (archive / "edition.json").exists() and json.loads((archive / "edition.json").read_text()) != edition:
            raise ValueError("Use a separate archive for a changed Ministry directory edition")
        write(archive / "edition.json", edition)
        if args.action == "seed":
            if args.kind == "diagram":
                seed_diagrams(archive, index, args.seed_manifest)
            else:
                approved = {
                    k: v for area in directory["areas"] for k, v in load_weekday_tables(data, area).items()
                }
                seed(archive, index, approved, args.seed_manifest)
        records = accepted(archive, index, args.kind)
        skipped = json.loads((archive / "review.json").read_text()) if (archive / "review.json").exists() else {}
        order = priority_order(
            directory, records, skipped, index, args.phase, args.priority_id, args.priority_failures
        )
        if args.action == "fetch":
            capture(archive, index, records, skipped, args, order)
        if args.action in ("seed", "manifest"):
            manifest(archive, records, args.kind)
        print(json.dumps(summary(directory, records, skipped) | {"next_route_ids_at_start": order[:5]}, indent=2))


if __name__ == "__main__":
    main()
