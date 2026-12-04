"""Refresh the public item directories, images and supporting editions independently."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from municipal_catalog_photos import HOSTS, check_area
from municipal_item_catalog import FIRST_REVIEW, load, photo_key, records, validate_rows
from weekly_io import ROOT, TAIWAN, json_bytes, stamp, write


def reconcile(path, fresh, dates, today):
    validate_rows(fresh)
    prior = load(path)
    old = {row["key"]: row for row in records(prior)}
    current = {row["key"]: row for row in fresh}
    added, removed = current.keys() - old.keys(), old.keys() - current.keys()
    changed = {k for k in old.keys() & current.keys() if old[k] != current[k]}
    if len(removed) > max(3, len(old) // 5):
        raise ValueError(f"{len(removed)} of {len(old)} old keys disappeared. Verify the source edition before replacing it.")
    # Preserve the source format and the introduction date of unchanged instructions.
    dates = {k: v for k, v in dates.items() if k in current}
    for k in sorted(added | changed):
        if k in added or any(old[k].get(f) != current[k].get(f) for f in
                             ("instructions", "category", "classification", "handoff", "district_rules", "days", "district")):
            dates[k] = today
    if fresh != records(prior):
        updated = {**prior, "records": fresh} if isinstance(prior, dict) else fresh
        write(path, json_bytes(updated))
    return dates, {"status": "changed" if added or removed or changed else "unchanged", "count": len(fresh),
                   "added": len(added), "removed": len(removed), "changed": len(changed),
                   "added_keys": sorted(added), "removed_keys": sorted(removed), "changed_keys": sorted(changed)}


def run(data, include_photos=True):
    from municipal_catalog_north import fetch_taipei, fetch_taoyuan
    from municipal_catalog_central import fetch_taichung, fetch_changhua
    from municipal_catalog_guides import fetch_yilan, fetch_kaohsiung, fetch_kinmen, fetch_pingtung, watch_source

    fetches = {"taipei": fetch_taipei, "taoyuan": fetch_taoyuan, "taichung": fetch_taichung,
               "changhua": fetch_changhua, "yilan": fetch_yilan, "kaohsiung": fetch_kaohsiung,
               "kinmen": fetch_kinmen, "pingtung": fetch_pingtung}
    today = datetime.now(TAIWAN).date().isoformat()
    dates_path = data / "weekly/municipal-item-dates.json"
    dates = load(dates_path, {})
    sources = {}
    def refresh(area):
        path = data / "municipal-items" / (area + ".json")
        results = {}
        revised = dates.get(area, {})
        try:
            fresh = fetches[area]()
            revised, results[area] = reconcile(path, records(fresh), revised, today)
        except Exception as exc:
            results[area] = {"status": "failed", "detail": str(exc)[:350]}
        if include_photos and area in HOSTS:
            try:
                health_path = data / "weekly" / ("municipal-photos-" + area + ".json")
                prior = load(health_path, {})
                rows = [{**r, "photos": [photo_key(u) for u in r["photos"]]} for r in records(load(path))]
                health, result = check_area(area, rows, prior)
                write(health_path, json_bytes(health))
                results[area + "-photos"] = result
            except Exception as exc:
                results[area + "-photos"] = {"status": "failed", "detail": str(exc)[:350]}
        return area, revised, results

    with ThreadPoolExecutor(max_workers=4) as pool:
        for area, revised, results in pool.map(refresh, fetches):
            revised = {key: value for key, value in revised.items() if value != FIRST_REVIEW}
            if revised:
                dates[area] = revised
            else:
                dates.pop(area, None)
            sources.update(results)
    if dates or dates_path.exists():
        write(dates_path, json_bytes(dates))

    manifest = load(data / "municipal-guide-sources/manifest.json")["sources"]
    state_path = data / "weekly/municipal-guide-editions.json"
    state = load(state_path, {})
    def edition(entry):
        if entry["kind"] == "external":
            return entry["id"], None, {"status": "manual_review", "detail": entry["reason"]}
        current = None
        try:
            current = watch_source(entry)
            baseline = entry["baseline"]
            changed = current != baseline
            result = {"status": "needs_review" if changed else "unchanged", "url": entry["url"],
                      "detail": "Publisher text or an attachment changed. Review the local item rules." if changed else ""}
        except Exception as exc:
            result = {"status": "failed", "detail": str(exc)[:350], "url": entry["url"]}
        return entry["id"], current, result
    with ThreadPoolExecutor(max_workers=4) as pool:
        for key, edition_info, result in pool.map(edition, manifest):
            sources["guide-" + key] = result
            if result["status"] == "needs_review":
                state[key] = edition_info
            elif result["status"] == "unchanged":
                state.pop(key, None)
    if state or state_path.exists():
        write(state_path, json_bytes(state))
    return sources


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", required=True, type=Path)
    args = parser.parse_args()
    sources = run(ROOT / "data")
    write(args.report, json_bytes({"checked_at": stamp(), "sources": sources}))
    raise SystemExit(int(any(r["status"] == "failed" for r in sources.values())))
