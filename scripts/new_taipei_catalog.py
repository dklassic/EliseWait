"""Build the reviewed New Taipei dictionary overlay from the publisher and editorial records."""
import copy
from collections import Counter
from datetime import date
import hashlib
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit


SOURCE = "https://recycle.ntpc.gov.tw/Article/Index/category16"
LANG = "zh-Hant-TW"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def preserve_bag_condition(rule):
    # This physical identity includes dirty shopping bags. Both directory
    # headwords expressly describe only clean bags.
    if rule["item"] == "plastic-bag" and not rule.get("condition") and rule["source_name"] in {
        "乾淨塑膠袋", "乾淨塑膠袋、乾淨黑色塑膠袋",
    }:
        rule.update(condition="clean", condition_names=bilingual(rule["source_name"], "Clean plastic bags"))


# These publisher directions require special handling even though their directory
# action is "consult". An optional dealer or recycling-centre return is compatible
# with a material rule that already specifies municipal pickup.
SPECIALIST_DIRECTIONS = {
    "為事業廢棄物，請自行委託合法的清除處理業者清運處理。",
    "為裝潢廢棄物，應由施工廠商或合格的清除業者進行清除。",
    "玻璃水晶燈(Glass crystal chandeliers)為裝潢廢棄物，應由施工廠商或合格的清除業者進行清除。",
    "委託合法公民營廢棄物清除處理業者收運。",
    "請交由生產或販賣業者逆向回收。",
    "為逆向回收物，非公告應回收物，請交由生產或販賣業者逆向回收。",
    "為逆向回收物，非公告應回收物，請交由生產或販賣業者逆向回收，或是二手再利用。",
    "為逆向回收物，非公告應回收物，請洽詢領取砂包之原單位進行回收處理。",
    "非公告應回收物，請交由生產或販賣業者逆向回收。",
    "非公告應回收物，請交由生產或販賣業者逆向回收，或是二手再利用。",
    "為逆向回收物，請交由生產或販賣業者逆向回收。易自燃，請與其他物品、資收物分開儲放，以免引起火災。",
    "交原販賣業者逆向回收。若業者拒收，可洽消防器材商家。",
    "胰島素針具交回原醫療院所，減害計畫針具交指定藥局或衛生所。大量醫療廢棄物交清除機構，清潔隊不代收。",
    "為不可回收物品亦無法焚化，請優先二手再利用、二手家具拍賣或洽詢本局幸福小站是否有媒合需求。如無法再利用，請自行委託合格的清除業者清運處理。",
}


def restricts_pickup(directions, district=None):
    text = directions.strip()
    if text in SPECIALIST_DIRECTIONS:
        return True
    if any(phrase in text for phrase in ("大型電器請事先預約收運", "若體積較大，請於丟出前先與清潔隊約定時間收運",
                                         "若體積較大，請於丟出前與清潔隊約定時間收運")):
        return True
    # Changhua's county row names both accepting and declining towns. Only a
    # selected district within the explicitly declining group has this restriction.
    excluded, sep, _ = text.partition("不收運。")
    return bool(district and sep and district in excluded.split("、"))


def review_digest(row):
    """A change to the city's meaning or linked directions requires bilingual review."""
    fields = [row[k] for k in ("classification", "recycling_status", "disposal_guidance")]
    fields.extend([row.get("reminder") or "", [[link["label"], link["url"]] for link in row.get("links", [])]])
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def search_key(text):
    # Mirrors the dictionary's separator and width folding for product names.
    text = unicodedata.normalize("NFKC", text).lower()
    return " ".join("".join(c if c.isalnum() else " " for c in text).split())


def bilingual(chinese, english):
    if not chinese.strip() or not english.strip():
        raise ValueError("Empty bilingual catalog text")
    return {LANG: chinese, "en": english}


def item_aliases(item, lang, names):
    seen = {search_key(word) for word in [item["names"][lang], *item["aliases"][lang]]}
    seen.update(search_key(word) for word in item["common_typos"][lang])
    for name in names:
        key = search_key(name)
        if key and key not in seen:
            item["aliases"][lang].append(name)
            seen.add(key)


def catalog_photo_links(urls, health, thumbs):
    links = []
    for url in urls:
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.netloc != "recycle.ntpc.gov.tw" or not parsed.path.startswith("/Upload/"):
            raise ValueError(f"Unexpected photo source {url}")
        check = health.get(url, {})
        ok = check.get("status") == "ok" or (check.get("status") == "failed" and check.get("last_ok")
                                             and check.get("last_definitive_status") == "ok")
        if not ok:
            continue
        link = {"url": url}
        thumb = thumbs.get(url)
        if thumb and check.get("sha256") == thumb["original_sha256"]:
            link["thumbnail"] = "." + thumb["path"]
        links.append(link)
    return links


def build_overlay(root, base_items, area):
    data = root / "data"
    editorial = data / "new-taipei-items"
    source = read_json(data / "snapshots/new-taipei-recycling-items.json")
    rows = {r["name"]: r for r in source["records"]}
    if len(rows) != len(source["records"]) or not rows:
        raise ValueError("Duplicate or empty New Taipei catalog")
    bindings = read_json(editorial / "items.json")
    guidance = read_json(editorial / "guidance.json")
    reminders = read_json(editorial / "reminders.json")
    reminder_actions = read_json(editorial / "reminder-actions.json")
    classes = read_json(editorial / "classifications.json")
    digests = read_json(editorial / "review-digests.json")
    if bindings.keys() != digests.keys():
        raise ValueError("New Taipei item mappings and review digests must cover the same source rows")
    photo_health = read_json(data / "weekly/new-taipei-recycling-photos.json")["photos"]
    thumbs = read_json(data / "new-taipei-recycling-thumbnails.json")["thumbnails"]
    for source_url, thumb in thumbs.items():
        expected = thumb["sha256"]
        if not re.fullmatch(r"[a-f0-9]{64}", expected) or thumb["path"] != f"/media/new-taipei/{expected}.jpg":
            raise ValueError(f"Invalid thumbnail path for {source_url}")
        asset = root / "crates/trash-web/static" / thumb["path"].lstrip("/")
        if hashlib.sha256(asset.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Thumbnail digest mismatch for {source_url}")

    base = {item["id"]: item for item in base_items}
    exclusions = {name: binding["reason"] for name, binding in bindings.items() if binding.get("excluded")}
    if any(not reason.strip() for reason in exclusions.values()):
        raise ValueError("An excluded city item needs a review reason")
    bindings = {name: binding for name, binding in bindings.items() if name not in exclusions}
    memberships = {name: [binding["id"], *binding.get("also_ids", [])] for name, binding in bindings.items()}
    # A directory row can also supply evidence for an independently catalogued subtype.
    # Validate those secondary IDs without adding other cities' items to this directory.
    additional_ids = set(base)
    for filename, section in (("shared-item-identities.json", "items"), ("shared-item-splits.json", "new_items")):
        path = data / filename
        if path.exists():
            additional_ids.update(read_json(path).get(section, {}))
    for name, ids in memberships.items():
        if len(set(ids)) != len(ids) or not additional_ids.issuperset(ids[1:]):
            raise ValueError(f"Invalid additional dictionary bindings on {name}")
    counts = Counter(item_id for ids in memberships.values() for item_id in ids)
    items, rules = {}, []
    coverage = {"published": [], "pending": sorted(rows.keys() - bindings.keys() - exclusions.keys()),
                "withdrawn": [], "excluded": exclusions}
    for name, binding in sorted(bindings.items()):
        item_id = binding["id"]
        if item_id not in base and not re.fullmatch(r"ntpc-[a-z0-9]+(?:-[a-z0-9]+)*", item_id):
            raise ValueError(f"Unknown shared item ID {item_id} on {name}")
        english = binding["en"]
        if item_id not in items:
            items[item_id] = copy.deepcopy(base[item_id]) if item_id in base else {
                "schema_version": 1, "id": item_id, "names": bilingual(name, english),
                "aliases": {LANG: [], "en": []}, "common_typos": {LANG: [], "en": []},
            }
        item = items[item_id]
        item_aliases(item, LANG, [name, *binding.get("aliases_zh", [])])
        item_aliases(item, "en", [english, *binding.get("aliases_en", [])])
        reviewed = binding.get("reviewed", "2026-12-04")
        date.fromisoformat(reviewed)
        rule = {"item": item_id, "effective_from": reviewed, "covers_subareas": True, "listed": True,
                "source_url": SOURCE, "source_name": name}
        row = rows.get(name)
        if row is None or review_digest(row) != digests[name]:
            # A live publisher change cannot silently inherit the old pickup instructions.
            coverage["withdrawn" if row is None else "pending"].append(name)
            rule.update(stream="check", action_kind="consult", action_url=SOURCE,
                        instructions=bilingual("此市府詞條已更新或下架，請向新北市環保局確認交付方式。",
                                               "The city changed or removed this entry. Confirm the handoff with New Taipei."))
            rules.append(rule)
            continue
        advice = row["disposal_guidance"]
        reminder = " ".join(row.get("reminder", "").split())
        reviewed_action = {**guidance[" ".join(advice.split())], **reminder_actions.get(reminder, {}),
                           **binding.get("action", {})}
        zh_text, en_text = advice, reviewed_action["en"]
        if row.get("reminder"):
            zh_text += "\n" + row["reminder"]
            en_text += "\n" + reminders[" ".join(row["reminder"].split())]
        kind = reviewed_action["action_kind"]
        stream = reviewed_action["stream"]
        if stream not in ("general", "recycling", "food", "bulky", "check"):
            raise ValueError(f"Unknown sorting stream on {name}")
        if kind == "pickup" and reviewed_action.get("pickup_stream") not in ("general", "food", "recycling"):
            raise ValueError(f"Missing or invalid pickup service on {name}")
        if kind not in ("pickup", "booking", "dropoff", "consult", "components"):
            raise ValueError(f"Unknown disposal action on {name}")
        action_url = reviewed_action.get("action_url") or (area["tracker_url"] if kind == "pickup" else SOURCE)
        rule.update(stream=stream, action_kind=kind, action_url=action_url, instructions=bilingual(zh_text, en_text),
                    official_status=row["recycling_status"], official_category=row["classification"],
                    official_category_en=classes[row["classification"]])
        if kind == "consult":
            # The reviewed guidance or reminder explicitly gives alternative or
            # specialist handling. A withdrawn/unreviewed row above has no such claim.
            rule["published_handoff"] = True
            if restricts_pickup(advice) or restricts_pickup(reminder):
                rule["restricts_pickup"] = True
        for key in ("pickup_stream", "steps"):
            if reviewed_action.get(key):
                rule[key] = reviewed_action[key]
        if row.get("links"):
            rule["source_links"] = [link for link in row["links"] if urlsplit(link["url"]).scheme == "https"]
        links = catalog_photo_links(row.get("photos", []), photo_health, thumbs)
        if links:
            rule["photos"] = links
        rules.append(rule)
        coverage["published"].append(name)
    expanded = []
    for rule in rules:
        name = rule["source_name"]
        for item_id in memberships[name]:
            variant = {**rule, "item": item_id}
            if counts[item_id] > 1:
                key = hashlib.sha256(name.encode()).hexdigest()[:12]
                variant.update(condition="source-" + key, condition_names=bilingual(name, bindings[name]["en"]))
            preserve_bag_condition(variant)
            expanded.append(variant)
    return {"area": area["id"], "reviewed": max(r["effective_from"] for r in rules),
            "items": list(items.values()), "rules": expanded, "coverage": coverage}


if __name__ == "__main__":
    # Print one approval fingerprint. The reviewer includes it with the mapping and translation change.
    import argparse
    parser = argparse.ArgumentParser(description="Print the review digest for one current New Taipei source entry.")
    parser.add_argument("city_item", help="exact published item name")
    name = parser.parse_args().city_item
    records = read_json(Path(__file__).resolve().parents[1] / "data/snapshots/new-taipei-recycling-items.json")["records"]
    match = next((row for row in records if row["name"] == name), None)
    if match is None:
        parser.error(f"No city item named {name!r}")
    print(review_digest(match))
