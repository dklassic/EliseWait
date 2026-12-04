"""Refresh New Taipei household item guidance and independently check its photo links."""
import argparse
from collections import Counter
from datetime import datetime, timedelta
from html.parser import HTMLParser
from http.client import IncompleteRead
from pathlib import Path
import re
import tomllib
from urllib.parse import urljoin, urlsplit

from new_taipei_catalog import review_digest
from weekly_io import ROOT, digest, json_bytes, preserve_on_error, read_json, snapshot_bytes, stamp, write
from weekly_recycling_photos import CITY, DEPLOYMENT, PHOTO_PATH, THUMB_PATH, approve, examine, request, sweep

SOURCE = "new-taipei-recycling-items"
GUIDE = CITY + "/Article/Index/category16"
LOOKUP = CITY + "/Article/AjaxSearch"
LOOKUP_PATH = re.compile(r"/Article/AjaxSearch")
CONTACT = "crd-rubbish.epd.ntpc.gov.tw"


def clean(parts):
    lines = (" ".join(line.split()) for line in "".join(parts).split("\0"))
    return "\n".join(line for line in lines if line)


def guidance_link(value):
    link = urlsplit(urljoin(CITY, value))
    if link.scheme == "http" and link.netloc == CONTACT:
        link = link._replace(scheme="https")
    if link.scheme != "https" or link.username or link.password or link.port or not link.hostname:
        raise ValueError("Unexpected link in publisher guidance")
    return link.geturl()


class ItemsParser(HTMLParser):
    """Publisher emits paired desktop and mobile tables. Only the first contains labeled columns."""
    def __init__(self):
        super().__init__()
        self.mode = None
        self.rows = []
        self.cell = self.link = None
        self.records = []
        self.mobile = []
        self.container_depth = 0
        self.complete = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag == "div":
            if self.container_depth or {"content_box", "search"} <= set(classes):
                self.container_depth += 1
        if tag == "table" and "search_item" in classes:
            if self.mode or not self.container_depth:
                raise ValueError("Unexpected publisher table nesting")
            self.mode = "mobile" if "mobile" in classes else "desktop" if "a11y_focus" in classes else None
            if self.mode is None:
                raise ValueError("Unknown item table layout")
            self.rows, self.photos, self.links = [], [], []
        if not self.mode:
            return
        if tag == "tr":
            self.rows.append([])
        elif tag in {"td", "th"}:
            if self.cell is not None or not self.rows:
                raise ValueError("Malformed item table")
            self.cell = {"classes": classes, "parts": []}
            self.rows[-1].append(self.cell)
        elif tag == "img" and self.cell and "item_img" in self.cell["classes"]:
            self.photos.append(approve(urljoin(CITY, attrs["src"]), CITY, PHOTO_PATH))
        elif tag == "a" and self.cell:
            self.link = {"url": guidance_link(attrs["href"]), "parts": []}
        elif tag in {"br", "p", "li"} and self.cell:
            self.handle_data("\0")

    def handle_data(self, text):
        if self.cell:
            self.cell["parts"].append(text)
        if self.link:
            self.link["parts"].append(text)

    def handle_endtag(self, tag):
        if tag == "div" and self.container_depth:
            self.container_depth -= 1
            if not self.container_depth:
                self.complete = True
        if not self.mode:
            return
        if tag == "a" and self.link:
            self.links.append({"url": self.link["url"], "label": clean(self.link["parts"])})
            self.link = None
        elif tag in {"td", "th"}:
            self.cell = None
        elif tag == "table":
            self.finish_table()
            self.mode = None

    def finish_table(self):
        rows = [[clean(c["parts"]) for c in row] for row in self.rows]
        if self.mode == "mobile":
            if (len(rows) not in {7, 9} or any(len(row) != 1 for row in rows)
                    or "item_tittle" not in self.rows[1][0]["classes"]
                    or rows[2][0] != "排出分類" or rows[4][0] != "排出方式建議"
                    or "recycle" not in self.rows[-1][0]["classes"]
                    or (len(rows) == 9 and rows[6][0] != "提醒事項")):
                raise ValueError("Unknown mobile item table layout")
            record = {"name": rows[1][0], "classification": rows[3][0], "disposal_guidance": rows[5][0],
                      "recycling_status": rows[-1][0], "photos": self.photos, "links": self.links}
            if len(rows) == 9 and rows[7][0]:
                record["reminder"] = rows[7][0]
            self.mobile.append(record)
            return
        if (len(rows) not in {2, 3} or len(rows[0]) != 5 or len(rows[1]) != 3 or
                rows[0][1:4] != ["物品名稱", "排出分類", "排出方式建議"] or
                "recycle" not in self.rows[0][-1]["classes"] or rows[0][-1] not in {"可回收", "不可回收"}):
            raise ValueError("Unexpected publisher columns or recycling status")
        name, classification, guidance = rows[1]
        if not all((name, classification, guidance)):
            raise ValueError("Missing item name, classification or disposal guidance")
        record = {"name": name, "classification": classification, "disposal_guidance": guidance,
                  "recycling_status": rows[0][-1], "photos": self.photos, "links": self.links}
        if len(rows) == 3:
            if len(rows[2]) != 2 or rows[2][0] != "提醒事項":
                raise ValueError("Unexpected extra row in " + name)
            if rows[2][1]:
                record["reminder"] = rows[2][1]
        self.records.append(record)


def parse(payload, previous):
    parser = ItemsParser()
    parser.feed(payload.decode("utf-8-sig"))
    parser.close()
    records = parser.records
    names = [r["name"] for r in records]
    if (not names or not parser.complete or parser.mode or records != parser.mobile or len(set(names)) != len(names)):
        raise ValueError("Incomplete, duplicated or mismatched desktop/mobile inventory")
    if previous and set(names).isdisjoint(previous):
        raise ValueError("Publisher inventory has no overlap with previous release")
    if len(previous.keys() - set(names)) > max(5, len(previous) // 10):
        raise ValueError("More than 10% of the previous catalog disappeared. Review the complete publisher response.")
    prior_photos = {url for row in previous.values() for url in row["photos"]}
    current_photos = {url for row in records for url in row["photos"]}
    if prior_photos and len(current_photos) < 0.90 * len(prior_photos):
        raise ValueError("More than 10% of advertised photos disappeared. Check the publisher response.")
    return sorted(records, key=lambda r: r["name"])


def config(data):
    reg = tomllib.loads((data / "sources.toml").read_text())
    source = next(s for s in reg["source"] if s["id"] == SOURCE)
    access = reg["access"][source["access"]]
    if source["weekly"] != "reference" or access["automated"] != "permitted":
        return None
    if (source["adapter"] != "new_taipei_recycling_items" or source["catalog"] != GUIDE or
            source["resources"] != {"lookup": LOOKUP} or access["hosts"] != [urlsplit(CITY).hostname]):
        raise ValueError("New Taipei lookup differs from the reviewed publisher endpoint")
    return source


def diff_rows(prior, current):
    return {"added": sorted(current.keys() - prior.keys()), "removed": sorted(prior.keys() - current.keys()),
            "changed": {k: sorted(f for f in prior[k].keys() | current[k].keys() if prior[k].get(f) != current[k].get(f))
                        for k in sorted(prior.keys() & current.keys()) if prior[k] != current[k]}}


def photo_changes(prior, current):
    added = sorted(current.keys() - prior.keys())
    removed = sorted(prior.keys() - current.keys())
    changed = {}
    for url in sorted(current.keys() & prior.keys()):
        fields = [k for k in ("status", "sha256", "width", "height", "content_type") if prior[url].get(k) != current[url].get(k)]
        if fields:
            changed[url] = {f: [prior[url].get(f), current[url].get(f)] for f in fields}
    return {"added": added, "removed": removed, "changed": changed}


def editorial_review(data, rows):
    items = read_json(data / "new-taipei-items/items.json", {})
    reviewed = read_json(data / "new-taipei-items/review-digests.json", {})
    pending = sorted(rows.keys() - items.keys())
    removed = sorted(items.keys() - rows.keys())
    changed = sorted(k for k in rows.keys() & items.keys() if review_digest(rows[k]) != reviewed.get(k))
    excluded = {k: v["reason"] for k, v in items.items() if k in rows and isinstance(v, dict) and v.get("excluded") and v.get("reason")}
    published = len(rows) - len(pending) - len(changed) - len(excluded.keys() - set(changed))
    return {"status": "review_required" if pending or removed or changed else "checked", "count": len(rows),
            "published": published, "pending": pending, "missing_labels": removed, "changed_guidance": changed,
            "excluded": excluded, "detail": f"{published} reviewed, {len(pending)} new, {len(changed)} changed, "
                      f"{len(removed)} missing, {len(excluded)} excluded"}


def thumbnail_checks(data_dir, photos, previous, now, fetch):
    manifest = read_json(data_dir / "new-taipei-recycling-thumbnails.json", {"thumbnails": {}})["thumbnails"]
    result = {}
    for source, pin in sorted(manifest.items()):
        href = approve(urljoin(DEPLOYMENT, pin["path"]), DEPLOYMENT, THUMB_PATH)
        if (not pin["path"].startswith("/media/new-taipei/") or
                not all(re.fullmatch("[0-9a-f]{64}", pin[k]) for k in ("sha256", "original_sha256"))):
            raise ValueError("Invalid thumbnail manifest")
        old = previous.get(source, {})
        # A new thumbnail path can be awaiting its first release, even if a previous path had worked.
        same = old if old.get("path") == pin["path"] else {}
        entry = examine(href, same, now, fetch, thumbnail=True)
        if entry["status"] == "ok" and entry["sha256"] == pin["sha256"]:
            entry["verified_deployment"] = True
            entry.pop("pending_since", None)
            entry.pop("observed_sha256", None)
        elif entry["status"] == "ok":
            observed_hash = entry["sha256"]
            # A different decodable image is still the wrong public thumbnail.
            entry = {**same, "checked_at": now, "outcome": "attempted", "status": "invalid",
                     "last_definitive_status": "invalid", "observed_sha256": observed_hash,
                     "detail": "Deployed bytes differ from the reviewed thumbnail"}
        if entry["status"] in {"missing", "invalid"} and not same.get("verified_deployment") and entry.get("detail") in (
                "HTTP 404", "HTTP 410", "Non-image content type: text/html"):
            pending_since = same.get("pending_since", now)
            if datetime.fromisoformat(now) - datetime.fromisoformat(pending_since) < timedelta(days=7):
                entry.update(status="pending_deployment", pending_since=pending_since)
        entry["path"] = pin["path"]
        entry["source_matches"] = photos.get(source, {}).get("sha256") == pin["original_sha256"]
        result[source] = entry
    return result


def run(data, *, fetch=request, now=None):
    now = now or stamp()
    results = {}
    source = config(data)
    if not source:
        return {SOURCE: {"status": "skipped", "detail": "Source access or weekly import is disabled."}}
    snapshot = data / "snapshots" / (SOURCE + ".json")
    photo_state = data / "weekly/new-taipei-recycling-photos.json"
    previous = read_json(snapshot, {})
    previous_photos = read_json(photo_state, {})
    old = {r["name"]: r for r in previous.get("records", [])}
    records = list(old.values())
    try:
        mime, raw = fetch(LOOKUP, CITY, LOOKUP_PATH, data=b"id=", limit=12 << 20)
        if mime != "text/html":
            raise ValueError("Unexpected lookup content type " + mime)
        records = parse(raw, old)
        current = {r["name"]: r for r in records}
        changes = diff_rows(old, current)
        image_edits = {}
        for name in sorted(old.keys() | current.keys()):
            previous_urls = old.get(name, {}).get("photos", [])
            current_urls = current.get(name, {}).get("photos", [])
            if previous_urls != current_urls:
                image_edits[name] = {"previous": previous_urls, "current": current_urls}
        changed = any(changes.values())
        counts = {k: len(v) for k, v in changes.items()}
        source_hash = digest(raw)
        results[SOURCE] = {"status": "changed" if changed else "unchanged", "count": len(records), **counts,
                           "field_changes": changes, "photo_reference_changes": image_edits,
                           "source_sha256": source_hash, "checked_at": now}
        if image_edits:
            examples = ", ".join(list(image_edits)[:4])
            results[SOURCE]["detail"] = f"Photo references changed for {len(image_edits)} rows, including {examples}."
        if changed:
            release = {"source": GUIDE, "publisher": source["publisher"], "scope": "新北市家戶產生廢棄物",
                       "retrieved_at": now, "records": records, "parser_version": 1, "source_sha256": source_hash}
        else:
            release = previous
    except (OSError, IncompleteRead, ValueError, KeyError) as exc:
        results[SOURCE] = {"status": "failed", "detail": str(exc), "retained": len(old)}
        release = previous
    results["new-taipei-recycling-editorial"] = editorial_review(data, {r["name"]: r for r in records})
    prior = previous_photos.get("photos", {})
    owners = {}
    for row in [*old.values(), *records]:
        for url in row["photos"]:
            owners.setdefault(url, set()).add(row["name"])
    media_manifest = read_json(data / "new-taipei-recycling-thumbnails.json", {"thumbnails": {}})
    pins = media_manifest["thumbnails"]
    placeholders = set(media_manifest.get("placeholder_sha256", []))
    if any(not re.fullmatch("[0-9a-f]{64}", value) for value in placeholders):
        raise ValueError("Expected SHA-256 digests for known publisher placeholders")
    pending = {url for url, entry in prior.items() if entry.get("outcome") == "deferred"}
    urls = set(owners) | set(pins) | pending
    if results[SOURCE]["status"] == "failed":
        # A partial/broken response cannot retire a publisher link, even when only
        # the last photo manifest is available to restore the previously served URLs.
        urls.update(prior)
    photos = sweep(urls, prior, now, fetch, placeholder_hashes=placeholders)
    thumbnails = thumbnail_checks(data, photos, previous_photos.get("thumbnails", {}), now, fetch)
    for url, entry in photos.items():
        entry["items"] = sorted(owners.get(url, prior.get(url, {}).get("items", [])))
    changes = photo_changes(prior, photos)
    photo_counts = Counter(p["status"] for p in photos.values() if p.get("outcome") != "deferred")
    deferred = [u for u, p in photos.items() if p.get("outcome") == "deferred"]
    problems = {u for u, p in photos.items() if p["status"] != "ok"} | set(deferred)
    affected = sorted(problems | set(changes["changed"]) | set(changes["removed"]))
    observations = {}
    for url in affected:
        entry = photos.get(url, prior.get(url, {}))
        observations[url] = {"items": entry.get("items", []), "status": entry.get("status"),
                             "last_ok": entry.get("last_ok"), "detail": entry.get("deferred_reason", entry.get("detail", ""))}
    mismatches = {u: [p["http_content_type"], p["content_type"]] for u,p in photos.items()
                  if p["status"] == "ok" and p["http_content_type"] != p["content_type"]}
    examples = sorted({name for obs in observations.values() for name in obs["items"]})[:4]
    detail = f"{photo_counts['ok']}/{len(photos)} verified, {len(deferred)} deferred"
    if examples:
        detail += "; affected items: " + ", ".join(examples)
    results["new-taipei-recycling-photos"] = {"status": "failed" if problems else "checked", "count": len(photos),
        **{k: len(v) for k, v in changes.items()}, "by_status": dict(photo_counts), "attempted": len(photos) - len(deferred),
        "deferred": deferred, "field_changes": changes, "observations": observations, "header_mismatches": mismatches,
        "detail": detail}
    issues = any(p["status"] not in {"ok", "pending_deployment"} or not p["source_matches"] for p in thumbnails.values())
    thumbnail_counts = Counter(p["status"] for p in thumbnails.values())
    results["new-taipei-deployed-thumbnails"] = {"status": "review_required" if issues else "checked",
        "count": len(thumbnails), "checks": thumbnails,
        "detail": ", ".join(f"{n} {s}" for s,n in sorted(thumbnail_counts.items()))}
    with preserve_on_error([snapshot, photo_state]):
        if release != previous:
            write(snapshot, snapshot_bytes(release))
        catalog_last_ok = results[SOURCE].get("checked_at", previous_photos.get("catalog_last_ok", previous.get("retrieved_at")))
        write(photo_state, json_bytes({"checked_at": now, "catalog_last_ok": catalog_last_ok,
                                      "photos": photos, "thumbnails": thumbnails}))
    return results


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--report", type=Path, required=True)
    path = args.parse_args().report
    try:
        results = run(ROOT / "data")
    except Exception as exc:
        results = {SOURCE: {"status": "failed", "detail": str(exc)}}
    write(path, json_bytes({"checked_at": stamp(), "sources": results}))
    return int(any(r["status"] in {"failed", "review_required"} for r in results.values()))


if __name__ == "__main__":
    raise SystemExit(main())
