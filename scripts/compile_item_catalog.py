"""Compose the nationwide search dictionary and the supporting municipal records."""
import json
from pathlib import Path
import sys
import tomllib

from item_model import attach_materials
from item_identity_history import reconcile_identities
from municipal_item_catalog import build_municipal_overlay, load, name_index, safe_source
from municipal_rule_scopes import apply_rule_scopes
from new_taipei_catalog import LANG, build_overlay, item_aliases, search_key
from regional_item_readings import apply_regional_readings
from shared_items import build_shared_items


def separate_group_aliases(items, splits, redirects):
    """Keep component spellings on each component, and the full publisher name on its group."""
    by_id = {item["id"]: item for item in items}
    members_by_group = {}
    for published_id, split in splits.get("groups", {}).items():
        group = redirects.get(published_id, published_id)
        members = list(dict.fromkeys(redirects.get(i, i) for i in split["members"]))
        if group not in by_id or group in members or len(members) < 2 or any(i not in by_id for i in members):
            raise ValueError(f"Invalid split members on {published_id}: {members}")
        if group in members_by_group and members_by_group[group] != members:
            raise ValueError(f"Conflicting split memberships after merge on {group}")
        members_by_group[group] = members
        group_aliases = dict(by_id[group]["aliases"])
        for lang in (LANG, "en"):
            terms = {search_key(term) for i in members
                     for term in [by_id[i]["names"][lang], *by_id[i]["aliases"][lang]]}
            aliases = by_id[group]["aliases"][lang]
            group_aliases[lang] = [term for term in aliases if search_key(term) not in terms]
        by_id[group]["aliases"] = group_aliases
    # Older bookmarks can point to a group whose member was later split as well.
    def leaves(group, path):
        if group in path:
            raise ValueError(f"Cyclic item group: {group}")
        for member in members_by_group[group]:
            if member in members_by_group:
                yield from leaves(member, path | {group})
            else:
                yield member

    return {group: list(dict.fromkeys(leaves(group, set()))) for group in members_by_group}


def compile_catalog(root, areas, *, publisher_rows=None, scope_issues=None):
    data = root / "data"
    base = [tomllib.loads(path.read_text()) for path in sorted((data / "items").glob("*.toml"))]
    ntpc = next(area for area in areas if area["id"] == "new-taipei")
    overlays = [build_overlay(root, base, ntpc)]
    known = {item["id"]: item for item in [*base, *overlays[0]["items"]]}
    previous = load(data / "shared-item-identities.json", {})
    splits = load(data / "shared-item-splits.json", {"schema_version": 1})
    # New members must claim their exact city headwords on the very first
    # build, before a weekly refresh has persisted their identities.
    physical_names = {**previous.get("items", {}), **splits.get("new_items", {})}
    names = name_index(known.values(), physical_names)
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

    if splits.get("schema_version") != 1:
        raise ValueError("Unknown shared item split review version")
    active_areas = {area["id"] for area in areas}
    members = set()
    for group, split in splits.get("groups", {}).items():
        members.update(split["members"])
        if split.get("sources", {}).keys() - active_areas:
            raise ValueError(f"Unknown publisher area in split review on {group}")
    if splits.get("new_items", {}).keys() - members:
        raise ValueError("Split review defines unreferenced member identities")
    # Shared identity reconciliation remaps original rule objects in place and
    # expands local examples. Retain just the directly sourced rows for scopes.
    source_rules = {area["area"]: list(area["rules"]) for area in overlays}
    shared, redirects = build_shared_items(root, base, overlays, splits)
    shared, history, changes = reconcile_identities(
        shared, {item["id"] for item in base}, redirects, previous)
    # Keep the publisher headwords in identity history for matching future editions.
    by_id = {item["id"]: item for item in shared}
    review = tomllib.loads((data / "shared-item-review.toml").read_text())
    for ident, (zh, en) in review.get("list_names", {}).items():
        item = by_id[history["redirects"].get(ident, ident)]
        previous_names, previous_aliases = item["names"], item["aliases"]
        item["names"] = {LANG: zh, "en": en}
        item["aliases"] = {LANG: [], "en": []}
        for lang in (LANG, "en"):
            item_aliases(item, lang, [previous_names[lang], *previous_aliases[lang]])
    if publisher_rows is not None:
        publisher_rows.update(source_rules)
    apply_rule_scopes(data, shared, overlays, source_rules, {a["id"]: a["tracker_url"] for a in areas}, scope_issues)
    groups = separate_group_aliases(shared, splits, history["redirects"])
    apply_regional_readings(data, shared, history["redirects"])
    attach_materials(data, [*shared, *(i for overlay in overlays for i in overlay["local_groups"])])
    index = {"schema_version": 1, "items": shared, "zhuyin": tomllib.loads((data / "search/zhuyin.toml").read_text())}
    for overlay in overlays:
        del overlay["items"]
        overlay["evidence"] = overlay.pop("rules")
    return index, overlays, history, changes, groups


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    areas = tomllib.loads((root / "data/areas.toml").read_text())["area"]
    index, _, _, _, _ = compile_catalog(root, areas)
    json.dump(index, sys.stdout, ensure_ascii=False, separators=(",", ":"))
