"""Build each municipality's offline search overlay from its own publisher records."""
from collections import defaultdict
from copy import deepcopy
from datetime import date
from hashlib import sha256
import json
import re
from urllib.parse import quote, unquote, urlsplit

from new_taipei_catalog import LANG, bilingual, item_aliases, preserve_bag_condition, restricts_pickup, search_key
from municipal_catalog_photos import HOSTS, INLINE

FIRST_REVIEW = "2026-12-04"
STREAMS = {"recycling", "general", "food", "bulky", "other"}
EN_HANDOFF = {"general": "Give the item to the garbage collection crew.",
              "recycling": "Hand it to the recycling collection crew.",
              "food": "Use the food-scrap collection service.",
              "bulky": "Arrange bulky-waste collection."}


def load(path, default=None):
    return json.loads(path.read_bytes()) if path.exists() else default


def records(value):
    return value["records"] if isinstance(value, dict) else value


def safe_source(link):
    try:
        u = urlsplit(link)
        return u.scheme == "https" and bool(u.hostname) and not (u.username or u.password or u.port) and not any(c.isspace() for c in link)
    except (TypeError, ValueError):
        return False


def photo_key(link):
    # Publishers interchange percent encoding and literal Chinese filename characters.
    u = urlsplit(link)
    return u._replace(path=quote(unquote(u.path), safe="/-._~()!$&'+,;=@")).geturl()


def validate_rows(rows):
    if not isinstance(rows, list) or not rows:
        raise ValueError("Municipal source returned no records")
    keys = set()
    for r in rows:
        if not all(isinstance(r.get(k), str) and r[k].strip() for k in ("key", "name", "category", "instructions")):
            raise ValueError(f"Incomplete publisher item: {r.get('key')}")
        if r["key"] in keys or not safe_source(r["url"]) or not isinstance(r.get("photos"), list):
            raise ValueError(f"Invalid or duplicate municipal item: {r['key']}")
        keys.add(r["key"])
        if r.get("classification", "other") not in STREAMS or r.get("handoff") not in (*EN_HANDOFF, None):
            raise ValueError(f"Invalid municipal classification or service: {r['key']}")
        for branch in r.get("district_rules", []):
            if not branch["districts"] or not branch["instructions"].strip() or branch.get("handoff") not in (*EN_HANDOFF, None):
                raise ValueError(f"Invalid township instructions: {r['key']}")


def name_index(items, published_items=None):
    priorities = [defaultdict(set) for _ in range(4)]
    for item in items:
        local = item["id"].startswith("ntpc-")
        priorities[1 if local else 0][search_key(item["names"][LANG])].add(item["id"])
        for name in item["aliases"][LANG]:
            priorities[3 if local else 2][search_key(name)].add(item["id"])
    # A previously independent municipal headword outranks an alias from an
    # overlapping group. An exact authored or New Taipei headword still wins.
    published = {}
    for ident, obj in (published_items or {}).items():
        name = obj["names"][LANG]
        if ident.startswith("municipal-") and ident == item_id({"name": name}, {}):
            published[search_key(name)] = {ident}
    priorities.insert(2, published)
    return {k: ids for layer in reversed(priorities) for k, ids in layer.items()}


def item_id(row, known_ids):
    # A stable shared ID is safe only for an unambiguous full item name.
    key = search_key(row["name"])
    choices = known_ids.get(key, ())
    if len(choices) == 1:
        return next(iter(choices))
    return "municipal-" + sha256(key.encode()).hexdigest()[:20]


def reviewed_translation(row, translations):
    entry = translations.get(row["key"])
    if not entry:
        return row
    source = [row["name"], row["category"], row["instructions"]]
    digest = sha256(json.dumps(source, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    if entry["source_digest"] != digest:
        return row
    return {**entry, **row}


def variant_signature(rules, row):
    # Evidence can appear on different pages. Compare all resident-facing rules
    # together so a shared county default cannot hide different township exceptions.
    semantic = []
    for rule in rules:
        fields = {k: v for k, v in rule.items() if k not in ("source_url", "source_links", "photos")}
        if fields["action_url"] == rule["source_url"]:
            fields["action_url"] = None
        semantic.append(fields)
    labels = [row.get(field) for field in ("condition", "condition_name", "condition_en")]
    return json.dumps([labels, semantic], ensure_ascii=False, sort_keys=True)


def merge_evidence(target, other):
    photos = {entry["url"]: entry for entry in target.get("photos", [])}
    photos.update((entry["url"], entry) for entry in other.get("photos", []))
    if photos:
        target["photos"] = list(photos.values())
    links = {entry["url"]: entry for entry in target.get("source_links", [])}
    if target["source_url"] != other["source_url"]:
        links.setdefault(other["source_url"], {"label": "市府原始條目 · " + other["source_name"],
                                               "url": other["source_url"]})
    for entry in other.get("source_links", []):
        if entry["url"] != target["source_url"]:
            links.setdefault(entry["url"], entry)
    if links:
        target["source_links"] = list(links.values())


def distinct_labels(variants, lang):
    english = lang == "en"
    labels = [((r.get("condition_en") or r.get("name_en")) if english else r.get("condition_name"))
              or r["name"] for _, r in variants]
    groups = defaultdict(list)
    for i, label in enumerate(labels):
        groups[label.casefold()].append(i)
    for indexes in groups.values():
        if len(indexes) == 1:
            continue
        # Prefer a resident-usable distinction such as different collection
        # categories, then a short instruction. Some official pages differ only
        # in punctuation, so retain separate labeled source entries as a fallback.
        categories = [variants[i][1].get("category_en" if english else "category", "") for i in indexes]
        guidance = [" ".join(variants[i][0][0]["instructions"][lang].split()) for i in indexes]
        excerpt_limit = 80 if english else 38
        excerpts = [v if len(v) <= excerpt_limit else v[:excerpt_limit - 1] + "…" for v in guidance]
        # Avoid assigning a long repeated product title or two visually identical
        # snippets as the distinguishing text on the buttons.
        title = search_key(labels[indexes[0]]).replace(" ", "")[:8]
        repeat_title = any(search_key(text).replace(" ", "").startswith(title) for text in excerpts)
        choices = [categories] if repeat_title else [categories, excerpts]
        suffixes = next((xs for xs in choices if all(xs) and
                         len({"".join(search_key(x).split()) for x in xs}) == len(xs)), None)
        for number, i in enumerate(indexes, 1):
            suffix = suffixes[number - 1] if suffixes else (
                f"City entry {number}" if english else f"市府條目 {number}")
            labels[i] += " · " + suffix
    return labels


def municipal_variants(groups):
    result = []
    def scope(rule):
        return rule.get("district", ""), rule.get("village", "")

    for entries in groups.values():
        unique = {}
        for rules, row in entries:
            ordered = sorted(rules, key=scope)
            signature = variant_signature(ordered, row)
            prior = unique.get(signature)
            if prior is None:
                unique[signature] = (rules, row)
            else:
                for target, other in zip(sorted(prior[0], key=scope), ordered, strict=True):
                    merge_evidence(target, other)
        variants = list(unique.values())
        zh = distinct_labels(variants, LANG)
        en = distinct_labels(variants, "en")
        for (rules, row), zh_label, en_label in zip(variants, zh, en, strict=True):
            if row.get("condition") or len(variants) > 1:
                condition = row.get("condition") or "source-" + sha256(row["key"].encode()).hexdigest()[:16]
                for rule in rules:
                    rule["condition"] = condition
                    rule["condition_names"] = bilingual(zh_label, en_label)
            result.extend(rules)
    return result


def source_classification(area, row, scope):
    classification = scope.get("classification", row.get("classification", "other"))
    if area == "changhua" and scope is not row and "classification" not in scope:
        # The county recommendation is a separate column from each township's decision.
        explicit = re.search(r"列為(資源回收物|一般垃圾|生廚餘|熟廚餘)(?=[。，、；]|$)", scope["instructions"])
        if explicit:
            if "請分開" in scope["instructions"]:
                return "other"
            return {"資源回收物": "recycling", "一般垃圾": "general",
                    "生廚餘": "food", "熟廚餘": "food"}[explicit[1]]
    if (area == "taipei" and classification == "other" and scope.get("handoff") == "recycling"
            and row.get("recycling_status", "").startswith("不可回收")
            and "無法焚化" in scope["instructions"]):
        # Taipei sends this non-incinerable residual waste to the recycling crew for handling.
        return "general"
    return classification


def qualified_handoff(instructions):
    # Some directories give multiple destinations or require a special service.
    # This only recognizes a constraint: never guess a single truck from that prose.
    if re.search(r"(?:請|須|應|需|建議)(?:優先|自行|先行|先|另行|另外|直接)?"
                 r"(?:委託|預約|交由(?:原|販賣|銷售|經銷|合法|專業)|逆向回收|送交(?:醫療|藥局))"
                 r"|(?:洽|聯絡|聯繫)[^。，；]{0,24}(?:預約|約定|安排清運|辦理回收)"
                 r"|(?:由專車收運|經現場人員判定|依法委託|交由[^。，；]{0,12}逆向回收|交回原廠)",
                 instructions):
        return True
    destinations = re.findall(r"(?:交付|交給|交由|交)(?:給)?(?:清潔隊)?(垃圾車|資源回收車|回收車|資收車)", instructions)
    return "垃圾車" in destinations and any(d != "垃圾車" for d in destinations)


def build_municipal_overlay(root, area, known, names, dates, inline_checks):
    code = area["id"]
    data = root / "data"
    rows = records(load(data / "municipal-items" / (code + ".json")))
    validate_rows(rows)
    translations = load(data / "municipal-guide-sources/translations.json", {}).get(code, {})
    # Township branches and directory entries can share the same publisher wording.
    # A changed instruction stops matching until its English translation is reviewed.
    instruction_translations = load(data / "municipal-items" / (code + "-instructions-en.json"), {})
    photo_health = {photo_key(url): state for url, state in
                    load(data / "weekly" / ("municipal-photos-" + code + ".json"), {}).items()}
    items = {}
    groups = defaultdict(list)
    for source_row in rows:
        row = reviewed_translation(source_row, translations)
        source = row["url"]
        name = row["name"]
        if row.get("item_id") and row["item_id"] not in known:
            raise ValueError(f"Unknown reviewed dictionary binding for {code}: {row['item_id']}")
        ids = [row.get("item_id") or item_id(row, names)]
        if code == "taipei" and row["key"] == "desk-lamp":
            # Taipei names the LED subtype on the same card as its Chinese headword.
            ids = ["ntpc-desk-lamp", "ntpc-led-desk-lamp"]
        for extra_id in row.get("also_ids", []):
            if extra_id not in known or extra_id in ids:
                raise ValueError(f"Invalid additional dictionary binding for {code}: {extra_id}")
            ids.append(extra_id)
        for ident in ids:
            if ident not in items:
                items[ident] = deepcopy(known[ident]) if ident in known else {
                    "schema_version": 1, "id": ident, "names": bilingual(name, row.get("name_en") or name),
                    "aliases": {LANG: [], "en": []}, "common_typos": {LANG: [], "en": []}}
            item = items[ident]
            # One city card can cover distinct objects. Its handoff applies to
            # each reviewed member, but a sibling's name is not a synonym.
            if len(ids) == 1:
                item_aliases(item, LANG, [n for n in [name, *row.get("aliases", [])] if 0 < len(search_key(n)) <= 160])
                if row.get("name_en") and len(search_key(row["name_en"])) <= 160:
                    item_aliases(item, "en", [row["name_en"]])
            revised = dates.get(code, {}).get(row["key"], FIRST_REVIEW)
            date.fromisoformat(revised)
            variant_rules = []
            common = {"item": ident, "covers_subareas": True, "listed": True, "effective_from": revised,
                      "source_name": name, "source_url": source, "official_category": row["category"]}
            if code == "taichung":
                common["official_status"] = {"是": "可回收", "否": "不可回收"}[row["category"]]
                del common["official_category"]
            elif row.get("recycling_status"):
                common["official_status"] = row["recycling_status"].split("(")[0].strip()
            if row.get("category_en"):
                common["official_category_en"] = row["category_en"]
            if row.get("days"):
                common["days"] = row["days"]
            links = {link["url"]: link for link in row.get("source_links", []) if safe_source(link["url"]) and link.get("label")}
            if links:
                common["source_links"] = [{"url": u, "label": link["label"]} for u, link in links.items()]
            photos = []
            for raw in row["photos"]:
                url = photo_key(raw)
                if code not in HOSTS or not safe_source(url) or urlsplit(url).hostname != HOSTS[code]:
                    raise ValueError(f"Unexpected photo for {code}: {raw}")
                if photo_health.get(url, {}).get("status") == "ok":
                    if code in INLINE:
                        photo = {"url": url}
                        if inline_checks.get(code, {}).get("inline") is True:
                            photo["inline"] = True
                        photos.append(photo)
                    elif not photos:
                        photos.append({"url": source, "source_page": True})
            if row.get("illustrated") and not photos:
                photos.append({"url": source, "source_page": True})
            if photos:
                common["photos"] = photos
            def add(scope, district=None):
                handoff = scope.get("handoff")
                classification = source_classification(code, row, scope)
                action = {"bulky": "booking", **{k: "pickup" for k in ("general", "food", "recycling")}}.get(handoff, "consult")
                if scope.get("steps"):
                    if handoff:
                        raise ValueError(f"Mixed single and component handoffs for {code}/{row['name']}")
                    action = "components"
                advice = scope["instructions"]
                channels = row.get("channels", "").strip()
                if channels and channels.lower() not in ("無", "無none", "none", "無,none") and channels not in advice:
                    advice += "\n其他回收管道：" + channels
                translated = scope.get("instructions_en") or instruction_translations.get(scope["instructions"])
                english = translated or EN_HANDOFF.get(handoff) or "Follow the local authority’s instructions for this item."
                rule = {**common, "stream": "check" if classification == "other" else classification, "action_kind": action,
                        "action_url": area["tracker_url"] if action == "pickup" else source,
                        "instructions": bilingual(advice, english)}
                if not translated or advice != scope["instructions"] and not row.get("channels_en"):
                    rule["source_language_note"] = True
                if action == "consult" and (qualified_handoff(scope["instructions"])
                                            or (scope is row and row.get("district_rules"))):
                    rule["published_handoff"] = True
                if action == "consult" and restricts_pickup(scope["instructions"], district):
                    rule["published_handoff"] = True
                    rule["restricts_pickup"] = True
                if action == "pickup":
                    rule["pickup_stream"] = handoff
                if action == "components":
                    rule["steps"] = scope["steps"]
                if district:
                    rule["district"] = district
                variant_rules.append(rule)
            add(row, row.get("district"))
            for branch in row.get("district_rules", []):
                for district in branch["districts"]:
                    add(branch, district)
            groups[ident].append((variant_rules, row))
    rules = municipal_variants(groups)
    for rule in rules:
        preserve_bag_condition(rule)
    return {"area": code, "reviewed": max(r["effective_from"] for r in rules),
            "items": list(items.values()), "rules": rules, "source_count": len(rows)}
