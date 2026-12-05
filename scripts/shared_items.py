"""Build nationwide search identities while retaining each publisher's local rules."""
from collections import defaultdict
from copy import deepcopy
from hashlib import sha256
import json
import re
import tomllib

from municipal_item_catalog import item_id, load, records
from new_taipei_catalog import LANG, bilingual, item_aliases, review_digest, search_key


# A local decision, pickup channel or township does not identify an object.
LOCAL_HEADING = re.compile(
    r"(?:不?可以?|不能|得以)回收|回收排除|不可再利用|不收|向所在地公所|清潔隊|預約收運|"
    r"^其他類$|彈簧床墊回收（|智慧回收機的|長度及直徑限制|回收機限定|指定回收站|(?:鄉|鎮|市)的|頭份市|臺東市|莿桐鄉|褒忠鄉|南竿|埔里鎮"
)
# Aliases on these rows are members or fragments of publisher lists. Some even
# name the contents of a bottle. The directory builders retain them locally.
MATERIAL_SOURCES = ("reviewed-", "guide-", "material-", "table-", "feed-", "example-")


def read_review(path):
    return tomllib.loads(path.read_text()) if path.exists() else {}


def identity(ident, zh, en):
    return {"schema_version": 1, "id": ident, "names": bilingual(zh, en),
            "aliases": {LANG: [], "en": []}, "common_typos": {LANG: [], "en": []}}


def digest_row(row):
    subject = {key: value for key, value in row.items() if key != "photos"}
    return sha256(json.dumps(subject, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def pending_id(name):
    return "ntpc-pending-" + sha256(search_key(name).encode()).hexdigest()[:20]


def combine_names(target, source, include_aliases):
    for lang in (LANG, "en"):
        terms = [source["names"][lang]]
        if include_aliases:
            terms += source["aliases"][lang]
        item_aliases(target, lang, [n for n in terms if 0 < len(search_key(n)) <= 160])


def item_characteristics(item, categories, review):
    # A reviewed headword overrides the category for both dimensions, including an explicitly empty one.
    name = item["names"][LANG]
    if name in review.get("tags", {}) or name in review.get("materials", {}):
        tags = review.get("tags", {}).get(name, [])
        materials = review.get("materials", {}).get(name, [])
    else:
        tags = sorted({t for c in categories for t in review.get("category_tags", {}).get(c, [])})
        # A category can classify the handoff, packaging or contents. Only assign
        # a material when a reviewed item or physical form identifies it.
        materials = []
    item["tags"] = tags if tags or materials else ["directory-item"]
    if materials:
        item["materials"] = materials


def project_examples(overlay, source_rows, items, member_review, redirects, covered, english, split_sources, specific):
    """Expose a reviewed physical member in this city with its complete source qualifications."""
    area = overlay["area"]
    existing = {r["item"] for r in overlay["rules"]}
    by_source = defaultdict(list)
    for rule in overlay["rules"]:
        by_source[rule.get("source_name")].append(rule)
    proposals = defaultdict(list)
    memberships = []
    for key, binding in member_review.get(area, {}).items():
        source = source_rows.get(key)
        if source is None or digest_row(source) != binding["digest"]:
            continue
        for member in binding["items"]:
            ident = redirects.get(member, member)
            if ident not in items:
                names = member_review.get("examples", {}).get(member)
                if not names:
                    # An independently listed member can be withdrawn. A retained
                    # spelling in the group review supplies its identity below.
                    names = member_review.get("member_names", {}).get(member)
                if not names:
                    raise ValueError(f"Missing reviewed physical example {member} in {area}/{key}")
                items[ident] = identity(ident, *names)
            if not binding.get("identity_only"):
                memberships.append((ident, by_source[source["name"]], member != ident))
    for group, source_name, members in split_sources:
        group_rules = [rule for rule in by_source[source_name] if rule["item"] == group]
        # The original group remains readable. A broader publisher example
        # must not displace the city's dedicated entry for the child.
        memberships.extend((member, group_rules, False) for member in members if member not in specific)
    for ident, rules, merged in memberships:
        # A redirected member may already carry a different city record.
        # Preserve the original member’s reviewed local evidence as well.
        if not merged and (ident in existing or ident in covered):
            continue
        for rule in rules:
            member_rule = {**rule, "item": ident}
            member_rule.pop("published_handoff", None)
            member_rule.pop("restricts_pickup", None)
            proposals[ident].append(member_rule)
    for ident, proposals_for_item in sorted(proposals.items()):
        # When two source rows mention the same item, keep their scope and
        # expose distinct source labels if necessary, just as for directory rows.
        existing_rows = [r for r in overlay["rules"] if r["item"] == ident] if ident in existing else []
        qualify_variants([*existing_rows, *proposals_for_item], english)
        overlay["rules"].extend(proposals_for_item)


def qualify_variants(rules, english):
    sources = {r.get("source_name") for r in rules}
    if len(sources) < 2:
        return
    for rule in rules:
        if "condition" not in rule:
            name = rule["source_name"]
            rule["condition"] = "source-" + sha256(name.encode()).hexdigest()[:16]
            rule["condition_names"] = bilingual(name, english.get(name) or name)


def split_sources_for_area(area, splits, redirects, rows):
    # A group describes physical objects nationwide. Its instructions belong
    # only to the publisher and edition that actually listed those objects.
    by_name = defaultdict(list)
    for row in rows:
        by_name[row["name"]].append(row)
    digest = review_digest if area == "new-taipei" else digest_row
    for group, split in splits.get("groups", {}).items():
        members = [redirects.get(i, i) for i in split["members"]]
        reviewed = defaultdict(set)
        for source in split.get("sources", {}).get(area, []):
            reviewed[source["name"]].add(source["digest"])
        for name, approved in reviewed.items():
            # Retain district and condition variants when every live row under
            # this publisher name was reviewed. A new variant needs review.
            if by_name[name] and all(digest(row) in approved for row in by_name[name]):
                yield redirects.get(group, group), name, members


def build_shared_items(root, base_items, overlays, splits=None):
    """Return sorted nationwide items and old→current IDs. Local rules stay in their overlays."""
    data = root / "data"
    review = read_review(data / "shared-item-review.toml")
    tag_review = read_review(data / "shared-item-tags.toml")
    member_review = read_review(data / "shared-guide-members.toml")
    if splits is None:
        splits = load(data / "shared-item-splits.json", {})
    authored = {i["id"]: deepcopy(i) for i in base_items}
    items = dict(authored)
    areas = sorted(overlays, key=lambda a: (a["area"] != "new-taipei", a["area"]))
    sources = {}
    inputs = defaultdict(list)
    categories = defaultdict(set)
    for area in areas:
        code = area["area"]
        rows = load(data / "municipal-items" / (code + ".json"), [])
        sources[code] = {r["key"]: r for r in records(rows)}
        material = {r["name"] for r in sources[code].values() if r["key"].startswith(MATERIAL_SOURCES)}
        rules_by_item = defaultdict(list)
        for rule in area["rules"]:
            rules_by_item[rule["item"]].append(rule)
        local = []
        for obj in area["items"]:
            ident, name = obj["id"], obj["names"][LANG]
            if ident not in authored and LOCAL_HEADING.search(name):
                local.append(obj)
                continue
            rules = rules_by_item[ident]
            # A source group can be bound to an independently identified item.
            # Do not promote the group's examples as synonyms of that item.
            include_aliases = not any(r.get("source_name") in material for r in rules)
            inputs[ident].append((obj, include_aliases))
            categories[ident].update(r["official_category"] for r in rules if r.get("official_category"))
        area["local_groups"] = local

    redirects = dict(review.get("redirects", {}))
    if redirects.keys() & authored.keys() or redirects.keys() & set(redirects.values()):
        raise ValueError("Reviewed shared item redirects must point directly to a canonical item")
    for ident in sorted(inputs, key=lambda k: (k in redirects, k)):
        owner = redirects.get(ident, ident)
        if owner not in items:
            # If the primary publisher withdraws its row, a reviewed synonym still
            # uses the stable identity even before the weekly snapshot is reconciled.
            source = inputs[ident][0][0]["names"]
            if owner != ident:
                # A synonym can be the only city listing for a reviewed physical member.
                split = splits.get("new_items", {}).get(owner)
                example = member_review.get("examples", {}).get(owner)
                if split:
                    source = split["names"]
                elif example:
                    source = bilingual(*example)
            items[owner] = identity(owner, source[LANG], source["en"])
        for obj, include_aliases in inputs[ident]:
            combine_names(items[owner], obj, include_aliases)
        categories[owner].update(categories[ident])

    for ident, entry in splits.get("new_items", {}).items():
        if ident in redirects:
            raise ValueError(f"Split member redirects to another object: {ident}")
        child = items.get(ident)
        if child is None:
            child = identity(ident, entry["names"][LANG], entry["names"]["en"])
        elif search_key(child["names"][LANG]) != search_key(entry["names"][LANG]):
            raise ValueError(f"Unrelated split member ID already in use: {ident}")
        # A later city edition can independently list a previously split object.
        child["tags"] = sorted(set(child.get("tags", [])) | set(entry["tags"]))
        if entry.get("materials"):
            child["materials"] = sorted(set(child.get("materials", [])) | set(entry["materials"]))
        old_names = child["names"]
        child["names"] = dict(entry["names"])
        for lang in (LANG, "en"):
            # Keep publisher spellings alongside the reviewed bilingual name.
            aliases = [old_names[lang], *child["aliases"][lang]]
            child["aliases"][lang] = []
            item_aliases(child, lang, aliases)
        for lang, aliases in entry.get("aliases", {}).items():
            item_aliases(child, lang, aliases)
        items[ident] = child

    for area in areas:
        area_names = {i["id"]: i["names"]["en"] for i in area["items"]}
        english = {
            r["source_name"]: area_names.get(r["item"])
            for r in area["rules"] if r.get("source_name")
        }
        english.update({r["name"]: r["name_en"] for r in sources[area["area"]].values() if r.get("name_en")})
        originals = defaultdict(set)
        grouped_rules = defaultdict(list)
        for rule in area["rules"]:
            old = rule["item"]
            rule["item"] = redirects.get(old, old)
            originals[rule["item"]].add(old)
            grouped_rules[rule["item"]].append(rule)
        for ident, old in originals.items():
            if len(old) > 1:
                qualify_variants(grouped_rules[ident], english)
        guide = read_review(data / "sorting-guides" / (area["area"] + ".toml"))
        covered = {member for c in guide.get("choice", []) for member in c.get("listed_items", [])}
        code = area["area"]
        rows = sources[code].values()
        if code == "new-taipei" and splits.get("groups"):
            rows = load(data / "snapshots/new-taipei-recycling-items.json", {"records": []})["records"]
        split_sources = split_sources_for_area(code, splits, redirects, rows)
        specific = {r["item"] for r in read_review(data / "rules" / (code + ".toml")).get("rule", [])}
        specific.update(i for c in guide.get("choice", []) for i in c.get("items", []))
        project_examples(area, sources[code], items, member_review, redirects, covered, english, split_sources, specific)

        seen = set()
        unique_rules = []
        for rule in area["rules"]:
            signature = json.dumps(rule, sort_keys=True, ensure_ascii=False)
            if signature not in seen:
                unique_rules.append(rule)
                seen.add(signature)
        area["rules"] = unique_rules

    ntpc = next((a for a in areas if a["area"] == "new-taipei"), {})
    if ntpc:
        names = defaultdict(set)
        for obj in items.values():
            names[search_key(obj["names"][LANG])].add(obj["id"])
        bindings = load(data / "new-taipei-items/items.json", {})
        reviewed_source_names = set()
        for rule in ntpc["rules"]:
            # Pending identities have their own namespace. A later bilingual
            # review can rename an object or bind it to a pre-existing ID.
            name = rule.get("source_name")
            if name:
                names[search_key(name)].add(rule["item"])
                reviewed_source_names.add(name)
        for name in sorted(reviewed_source_names):
            owner = bindings.get(name, {}).get("id")
            owner = redirects.get(owner, owner)
            targets = names[search_key(name)]
            if owner in items:
                redirects[pending_id(name)] = owner
            elif len(targets) == 1:
                redirects[pending_id(name)] = next(iter(targets))
        pending_names = set(ntpc.get("coverage", {}).get("pending", []))
        snapshot = load(data / "snapshots/new-taipei-recycling-items.json", {"records": []})
        for row in snapshot["records"]:
            name = row["name"]
            if name not in pending_names or LOCAL_HEADING.search(name):
                continue
            key = search_key(name)
            if not 0 < len(key) <= 160:
                continue
            if len(names[key]) == 1:
                redirects[pending_id(name)] = next(iter(names[key]))
                continue
            ident = pending_id(name)
            items[ident] = identity(ident, name, name)
            categories[ident].add(row.get("classification"))

    # A new authored or NTPC entry can acquire the exact name from a former
    # municipal hash ID. Reuse the old bookmark only for a unique full name.
    primary = defaultdict(set)
    for obj in items.values():
        primary[search_key(obj["names"][LANG])].add(obj["id"])
    history = load(data / "shared-item-identities.json", {})
    for old, prior in history.get("items", {}).items():
        if old in items or old in redirects or not old.startswith("municipal-"):
            continue
        name = prior["names"][LANG]
        targets = primary[search_key(name)]
        if len(targets) == 1 and old == item_id({"name": name}, {}):
            redirects[old] = next(iter(targets))

    # Some physical items exist only as reviewed examples inside city lists.
    # Apply spelling reviews after all those identities have been assembled.
    for lang, key in ((LANG, "aliases_zh"), ("en", "aliases_en")):
        for ident, aliases in review.get(key, {}).items():
            owner = redirects.get(ident, ident)
            if owner in items:
                item_aliases(items[owner], lang, aliases)
        for ident, aliases in review.get("exclude_" + key, {}).items():
            if ident in items:
                excluded = {search_key(alias) for alias in aliases}
                items[ident]["aliases"][lang] = [alias for alias in items[ident]["aliases"][lang]
                                                if search_key(alias) not in excluded]

    for ident, obj in items.items():
        if not obj.get("tags") and not obj.get("materials"):
            item_characteristics(obj, categories[ident], tag_review)
    for area in areas:
        # Local group search entries remain available for old URLs and the
        # source directory. Global entries always use the same spelling/tags.
        area_ids = {r["item"] for r in area["rules"]} | {redirects.get(i["id"], i["id"]) for i in area["items"]}
        area["items"] = [items[i] for i in sorted(area_ids & items.keys())] + area["local_groups"]
    redirects = {old: current for old, current in redirects.items() if current in items and old not in items}
    return [items[i] for i in sorted(items)], dict(sorted(redirects.items()))
