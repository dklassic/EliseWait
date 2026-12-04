"""Refresh city bulky bookings and report evidence changes affecting calendars or contact numbers."""
import argparse
from collections import defaultdict
from datetime import datetime
from email.utils import parsedate_to_datetime
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import tomllib
import unicodedata
from urllib.error import HTTPError
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

from bulky_updates import SOURCES, merge_channels, published_rows
from weekly_io import ROOT, TAIWAN, download as download_bytes, json_bytes, read_json, write

SIZE_LIMIT = 8_000_000
HOLIDAYS = "https://esms.moenv.gov.tw/NoticeMessage"
RSS = "https://www.dep.gov.taipei/OpenData.aspx?SN=2C2095BE4C8C9540"
DIRECTORY = "https://data.gov.tw/api/v2/rest/dataset/6360"


def fetch(url):
    try:
        return download_bytes(url, {urlsplit(url).hostname}, SIZE_LIMIT)
    except HTTPError as exc:
        # The catalog publishes a download token. Keep it out of diagnostics.
        raise ValueError(f"{urlsplit(url).hostname} returned HTTP {exc.code}") from None


def city_snapshot(area, previous, date, download, service):
    catalog, resource, publisher, title = SOURCES[area]
    content = download(resource)
    rows = published_rows(area, content, {c["district"] for c in service["channel"] if c.get("district")})
    def index(records):
        return {(r["district"], r.get("team", "")): r for r in records}
    old, new = index(previous.get("rows", [])), index(rows)
    changed = old != new
    snapshot = {"area": area, "source_url": catalog, "title": title, "publisher": publisher,
                "resource": resource, "license": "Open Government Data License, version 1.0",
                "license_url": "https://data.gov.tw/license", "sha256": hashlib.sha256(content).hexdigest(),
                "app_updated": date if changed else previous["app_updated"], "app_checked": date, "rows": rows}
    return snapshot, {"status": "changed" if changed else "unchanged", "count": len(rows),
                      "added": len(new.keys() - old.keys()), "removed": len(old.keys() - new.keys()),
                      "changed": sum(old[k] != new[k] for k in new.keys() & old.keys()),
                      "detail": f"{len(rows)} published bulky booking records", "source": catalog}


def number(raw):
    value = unicodedata.normalize("NFKC", raw).split(";ext=")[0]
    main = re.split(r"轉|分機|#", value)[0].replace("+886", "0")
    return re.sub(r"[^0-9]", "", main)


def compare_directory(previous, download, services, names):
    data = json.loads(download(DIRECTORY))
    meta = data["result"]
    if data.get("success") is not True or meta.get("datasetId") != 6360 or str(meta.get("license")) != "1":
        raise ValueError("Unexpected cleaning-team catalog identity or license")
    urls = [r["resourceDownloadUrl"] for r in meta["distribution"] if r["resourceFormat"].upper() == "JSON"]
    if len(urls) != 1 or urlsplit(urls[0])[:3] != ("https", "data.moenv.gov.tw", "/api/v2/wr_s_04"):
        raise ValueError("Review a changed cleaning-team download")
    upstream = json.loads(download(urls[0]))
    by_phone = defaultdict(list)
    if not isinstance(upstream, list) or not upstream:
        raise ValueError("No cleaning teams in the published directory")
    covered = set()
    for row in upstream:
        county = row["county"]
        covered.add(county)
        for tel in re.split(r"[、，,;；/]", row["organizationtel"]):
            by_phone[county, number(tel)].append(row["organizationname"])
    if covered != set(names.values()):
        raise ValueError("Review a change to municipality coverage in the national cleaning team directory")
    confirmed, different = [], []
    total_phone = 0
    for area, service in services.items():
        for c in service["channel"]:
            if c["kind"] != "phone":
                continue
            total_phone += 1
            district = c.get("district", "")
            entry = f"{area}/{district}/{number(c['target'])}"
            matches = by_phone.get((names[area], number(c["target"])), [])
            if district and any(district in name for name in matches):
                confirmed.append(entry)
            else:
                different.append(entry)
    current = sorted(set(confirmed))
    lost = sorted(set(previous.get("confirmed", [])) - set(current))
    result = {"status": "review_required" if lost else "checked", "detail":
              f"{len(confirmed)}/{total_phone} district and general phone channels matched by municipality, district and base number. "
              f"{len(lost)} previously matching contacts need review.", "lost_matches": lost,
              "unconfirmed": sorted(different), "source": "https://data.gov.tw/dataset/6360"}
    return {"source": result["source"], "confirmed": current}, result


class HolidayBoard(HTMLParser):
    """Extract the Ministry's municipality headings and announcement fields, ignoring navigation."""
    def __init__(self):
        super().__init__()
        self.sections = defaultdict(list)
        self.title = []
        self.div_depth = 0
        self.area = None
        self.area_depth = None
        self.field = None
        self.field_end = None
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        classes = values.get("class", "").split()
        if tag == "title":
            self.in_title = True
        if tag == "div":
            self.div_depth += 1
            if "Anchor_point" in classes and values.get("id"):
                self.area = values["id"]
                self.area_depth = self.div_depth
            if self.area and "info" in classes:
                self.field, self.field_end = [], ("div", self.div_depth)
        if self.area and tag == "h3":
            self.field, self.field_end = [], ("h3", self.div_depth)
        if self.field is not None:
            if tag == "a" and values.get("href"):
                self.field.append(values["href"])
            elif tag == "img" and values.get("src"):
                self.field.extend([values["src"], values.get("alt", "")])

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if self.field is not None and self.field_end == (tag, self.div_depth):
            value = " ".join(" ".join(self.field).split())
            self.sections[self.area].append((tag, value))
            self.field = self.field_end = None
        if tag == "div":
            if self.div_depth == self.area_depth:
                self.area = self.area_depth = None
            self.div_depth -= 1

    def handle_data(self, data):
        if self.in_title:
            self.title.append(data)
        if self.field is not None:
            self.field.append(data)


def holiday_notices(previous, download, names):
    board = HolidayBoard()
    board.feed(download(HOLIDAYS).decode("utf-8-sig"))
    edition = re.search(r"(20\d\d)\s*春節", "".join(board.title))
    if not edition or set(board.sections) != set(names.values()):
        raise ValueError("Unexpected Ministry holiday board year or municipality coverage")
    areas = {}
    for area, entries in sorted(board.sections.items()):
        fields = [text for tag, text in entries if tag == "div"]
        if not fields or not all(fields) or not any(tag == "h3" for tag, _ in entries):
            raise ValueError(f"No holiday announcement fields for {area}")
        announced = any(not re.fullmatch(r"尚未公布[.…。\s]*", text) for text in fields)
        areas[area] = {"published": announced,
                       "sha256": hashlib.sha256(json.dumps(entries, ensure_ascii=False).encode()).hexdigest()}
    prior = previous.get("areas", {}) if previous.get("year") == edition[1] else {}
    changed = [name for name, row in areas.items() if prior.get(name) != row and (row["published"] or prior.get(name, {}).get("published"))]
    published = sum(row["published"] for row in areas.values())
    return {"year": edition[1], "source": HOLIDAYS, "areas": areas}, {
        "status": "review_required" if changed else "checked", "year": edition[1], "changed_areas": changed,
        "detail": f"{edition[1]} Lunar New Year: {published}/{len(areas)} municipalities with published details"
                  + (". Review changes for " + ", ".join(changed) if changed else ""), "source": HOLIDAYS}


def taipei_notices(previous, download):
    items = ET.fromstring(download(RSS)).findall("channel/item")
    if not items:
        raise ValueError("Empty or unrecognized Taipei news RSS")
    notices = {}
    for item in items:
        title = (item.findtext("title") or "").strip()
        if not title:
            raise ValueError("Missing Taipei news title")
        if not re.search(r"春節|垃圾|清運|收運|回收|停收", title):
            continue
        url = item.findtext("link") or ""
        if urlsplit(url)[:2] != ("https", "www.dep.gov.taipei") or url in notices:
            raise ValueError("Unrecognized or duplicate Taipei announcement link")
        text = item.findtext("description") or ""
        if not text:
            raise ValueError("Missing Taipei announcement text")
        notices[url] = {"title": title, "published": parsedate_to_datetime(item.findtext("pubDate")).astimezone(TAIWAN).date().isoformat(),
                        "sha256": hashlib.sha256(text.encode()).hexdigest()}
    notices = dict(sorted(notices.items()))
    changed = [{"url": url, **row} for url, row in notices.items() if previous.get("notices", {}).get(url) != row]
    return {"source": RSS, "notices": notices}, {"status": "review_required" if changed else "checked",
            "detail": f"{len(changed)} new or revised Taipei notices with collection or recycling keywords",
            "notices_to_review": changed, "source": RSS}


def run(data_dir, report_path, download=fetch, today=None):
    directory = data_dir / "service-updates"
    today = today or datetime.now(TAIWAN).date().isoformat()
    names = {r["id"]: r["name_zh"] for r in tomllib.loads((data_dir / "areas.toml").read_text())["area"]}
    services = {p.stem: tomllib.loads(p.read_text()) for p in sorted((data_dir / "bulky").glob("*.toml"))}
    jobs = {area + "-bulky": (lambda prior, a=area: city_snapshot(a, prior, today, download, services[a]))
            for area in SOURCES}
    def district_contacts(prior):
        # Use the published booking numbers in New Taipei. Taipei's village teams sit
        # below the district offices in the national register.
        effective = dict(services)
        area = "new-taipei"
        snapshot = read_json(directory / (area + "-bulky.json"))
        if snapshot is not None:
            effective[area] = {**services[area], "channel": merge_channels(services[area], snapshot)}
        return compare_directory(prior, download, effective, names)
    jobs["national-cleaning-contacts"] = district_contacts
    jobs["national-holiday-board"] = lambda prior: holiday_notices(prior, download, names)
    jobs["taipei-collection-news"] = lambda prior: taipei_notices(prior, download)
    results = {}
    for name, job in jobs.items():
        path = directory / (name + ".json")
        try:
            state, result = job(read_json(path, {}))
            write(path, json_bytes(state))
        except Exception as exc:
            result = {"status": "failed", "detail": str(exc)}
        results[name] = result
        print(f"{name}: {result['status']}. {result['detail']}", flush=True)
    write(report_path, json_bytes({"checked_at": today, "sources": results}))
    return int(any(r["status"] == "failed" for r in results.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=ROOT / "target/weekly-services.json")
    args = parser.parse_args()
    raise SystemExit(run(ROOT / "data", args.report))
