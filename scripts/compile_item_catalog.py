"""Compose the nationwide search dictionary and the supporting municipal records."""
import json
from pathlib import Path
import sys
import tomllib

from item_identity_history import reconcile_identities
from municipal_item_catalog import build_municipal_overlay, load, name_index, safe_source
from new_taipei_catalog import build_overlay
from regional_item_readings import apply_regional_readings
from shared_items import build_shared_items


def compile_catalog(root, areas):
    data = root / "data"
    base = [tomllib.loads(path.read_text()) for path in sorted((data / "items").glob("*.toml"))]
    ntpc = next(area for area in areas if area["id"] == "new-taipei")
    overlays = [build_overlay(root, base, ntpc)]
    known = {item["id"]: item for item in [*base, *overlays[0]["items"]]}
    names = name_index(known.values())
    dates = load(data / "weekly/municipal-item-dates.json", {})
    photos = load(data / "weekly/municipal-photo-display.json", {})
    for area in sorted(areas, key=lambda city: city["id"]):
        code = area["id"]
        area["item_catalog"] = f"data/{code}-items.json"
        if code == "new-taipei":
            continue
        directory = load(data / "municipal-items" / (code + ".json"))
        if isinstance(directory, dict) and directory.get("lookup_url"):
            if not safe_source(directory["lookup_url"]):
                raise ValueError(f"Invalid official item lookup for {code}")
            area["item_lookup_url"] = directory["lookup_url"]
        overlays.append(build_municipal_overlay(root, area, known, names, dates, photos))

    shared, redirects = build_shared_items(root, base, overlays)
    shared, history, changes = reconcile_identities(
        shared, {item["id"] for item in base}, redirects, load(data / "shared-item-identities.json", {}))
    apply_regional_readings(data, shared, history["redirects"])
    index = {"schema_version": 1, "items": shared, "zhuyin": tomllib.loads((data / "search/zhuyin.toml").read_text())}
    for overlay in overlays:
        del overlay["items"]
        overlay["evidence"] = overlay.pop("rules")
    return index, overlays, history, changes


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    areas = tomllib.loads((root / "data/areas.toml").read_text())["area"]
    index, _, _, _ = compile_catalog(root, areas)
    json.dump(index, sys.stdout, ensure_ascii=False, separators=(",", ":"))
