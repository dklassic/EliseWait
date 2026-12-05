"""Bind reviewed physical variants to a municipality's edition of a source rule."""
from collections import defaultdict
from hashlib import sha256
import re
import tomllib

from item_model import physical_forms
from municipal_item_catalog import load, records
from new_taipei_catalog import review_digest
from shared_items import digest_row


FACET = re.compile(r"(family|part|material|condition|size|construction):[a-z0-9]+(?:-[a-z0-9]+)*")


def facets(values, allow_absence=False):
    if not isinstance(values, list) or any(not isinstance(v, str) or not FACET.fullmatch(
            v.removeprefix("without:") if allow_absence else v) for v in values):
        raise ValueError(f"Invalid physical facts: {values!r}")
    if len(values) != len(set(values)):
        raise ValueError(f"Duplicate physical facts: {values!r}")
    return set(values)


def check_consistency(facts, name):
    exclusive = ({"condition:clean", "condition:dirty"}, {"condition:intact", "condition:broken"},
                 {"construction:single-material", "construction:composite"},
                 {"construction:ordinary-glass", "construction:tempered"}, {"size:large", "size:small"})
    if (any(group <= facts for group in exclusive)
            or "part:whole" in facts and any(f.startswith("part:") and f != "part:whole" for f in facts)
            or any(f.startswith("without:") and f.removeprefix("without:") in facts for f in facts)):
        raise ValueError(f"Contradictory physical facts on {name}: {sorted(facts)}")


def read_scopes(data, item_ids, area_ids, source_ids):
    forms = physical_forms(data)
    facts = {}
    for ident, properties in forms.items():
        if ident not in item_ids:
            raise ValueError(f"Unknown physical form {ident}")
        physical = set()
        for dimension, values in properties.items():
            if dimension == "components":
                continue  # A handle or lining cannot establish the material of the whole object.
            if not isinstance(values, list) or not values:
                raise ValueError(f"Invalid {dimension} on {ident}")
            physical.update(facets([f"{dimension}:{v}" for v in values], allow_absence=True))
        check_consistency(physical, ident)
        facts[ident] = physical
    scopes = []
    for path in sorted((data / "rule-scopes").glob("*.toml")):
        review = tomllib.loads(path.read_text())
        if review.keys() - {"scope"}:
            raise ValueError(f"Unknown rule scope fields in {path.name}")
        for scope in review.get("scope", []):
            fields = {"area", "source_item", "source_name", "digests", "requires"}
            if not fields <= scope.keys() or scope.keys() - fields - {"excludes", "determination", "source_kind", "items"}:
                raise ValueError(f"Missing or unknown municipal rule scope fields in {path.name}")
            if scope.get("source_kind", "catalog") not in {"catalog", "authored", "guide"}:
                raise ValueError(f"Unknown source kind in {path.name}")
            if (scope["area"] not in area_ids or scope["source_item"] not in source_ids
                    or not isinstance(scope["source_name"], str) or not scope["source_name"].strip()):
                raise ValueError(f"Unknown source for rule scope in {path.name}: {scope}")
            required, excluded = facets(scope["requires"]), facets(scope.get("excludes", []))
            check_consistency(required, scope["source_name"])
            dimensions = {value.split(":")[0] for value in required}
            if "family" not in dimensions or len(dimensions) < 2 or required & excluded:
                raise ValueError(f"Unqualified or contradictory rule scope for {scope['source_name']}")
            hashes = scope["digests"]
            if (not isinstance(hashes, list) or not hashes or len(hashes) != len(set(hashes))
                    or not all(isinstance(h, str) and re.fullmatch(r"[a-f0-9]{64}", h) for h in hashes)):
                raise ValueError(f"Invalid source fingerprint for {scope['source_name']}")
            if "determination" in scope:
                validate_determination(scope["determination"])
            scopes.append(scope)
    for scope in scopes:
        if "items" in scope:
            members = scope["items"]
            if (not isinstance(members, list) or not members or len(members) != len(set(members))
                    or any(i == scope["source_item"] or not scope_matches(facts.get(i, set()), scope) for i in members)):
                raise ValueError(f"Reviewed items do not satisfy the rule scope on {scope['source_name']}")
    return facts, scopes


def scope_matches(values, scope):
    # Knowing one material does not rule out others in a composite. Require
    # affirmative reviewed evidence of absence for an exclusion predicate.
    return values.issuperset(scope["requires"]) and all("without:" + e in values for e in scope.get("excludes", []))


def source_fingerprints(data, area):
    if area == "new-taipei":
        rows = load(data / "snapshots/new-taipei-recycling-items.json")["records"]
        digest = review_digest
    else:
        rows = records(load(data / "municipal-items" / (area + ".json")))
        digest = digest_row
    by_name = defaultdict(set)
    for row in rows:
        by_name[row["name"]].add(digest(row))
    return by_name


def local_source_rules(data, area, items, tracker_url):
    """Resolve original named municipal TOML rules with the same defaults as the web guide."""
    local = {"authored": [], "guide": []}
    path = data / "rules" / (area + ".toml")
    if path.exists():
        document = tomllib.loads(path.read_text())
        for rule in document.get("rule", []):
            item = items[rule["item"]]
            row = {**rule, "source_name": item["names"]["zh-Hant-TW"],
                   "covers_subareas": rule.get("covers_subareas", document.get("covers_subareas", False))}
            for key in ("effective_from", "effective_to"):
                if key in row:
                    row[key] = str(row[key])
            if row["action_kind"] == "pickup":
                row.setdefault("pickup_stream", row["stream"])
            local["authored"].append(row)
    path = data / "sorting-guides" / (area + ".toml")
    if path.exists():
        guide = tomllib.loads(path.read_text())
        for choice in guide.get("choice", []):
            for item in choice.get("listed_items", []):
                action = choice.get("action_kind") or ("booking" if choice.get("action") == "bulky" else "pickup")
                row = {"item": item, "source_name": choice["label"]["zh-Hant-TW"], "source_url": choice["source_url"],
                       "effective_from": str(guide["verdicts_from"]), "covers_subareas": True,
                       "stream": choice["stream"], "instructions": choice["guidance"], "action_kind": action,
                       "action_url": tracker_url if action == "pickup" else choice["source_url"]}
                for key in ("district", "condition", "condition_names"):
                    if key in choice:
                        row[key] = choice[key]
                if action == "pickup":
                    row["pickup_stream"] = choice.get("pickup_stream") or choice["stream"]
                local["guide"].append(row)
    return local


def validate_determination(branch):
    fields = {"quote", "stream", "action_kind"}
    optional = {"pickup_stream", "official_status", "instructions", "condition", "condition_names"}
    if not fields <= branch.keys() or branch.keys() - fields - optional:
        raise ValueError(f"Invalid reviewed source branch fields: {branch!r}")
    action = branch["action_kind"]
    if (not isinstance(branch["quote"], str) or not branch["quote"].strip()
            or branch["stream"] not in {"recycling", "food", "general", "check"}
            or action not in {"pickup", "consult"}
            or (action == "pickup") != ("pickup_stream" in branch)
            or "pickup_stream" in branch and branch["pickup_stream"] not in {"recycling", "food", "general"}
            or "official_status" in branch and branch["official_status"] not in {"不可回收", "可回收"}
            or branch.get("official_status") == "不可回收" and branch["stream"] == "recycling"):
        raise ValueError(f"Invalid reviewed source branch: {branch!r}")
    if (("condition" in branch) != ("condition_names" in branch)
            or "condition" in branch and not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", branch["condition"])):
        raise ValueError("Source branch needs a condition ID and bilingual names together")
    for field in ("condition_names", "instructions"):
        if field in branch and (branch[field].keys() != {"zh-Hant-TW", "en"}
                or not all(isinstance(v, str) and v.strip() for v in branch[field].values())):
            raise ValueError(f"Source branch {field} must be bilingual")


def reviewed_branch(rule, branch, tracker_url):
    # A headword can have several district or condition variants. Only the
    # variants actually containing this reviewed clause can grant its verdict.
    if branch["quote"] not in rule["instructions"]["zh-Hant-TW"]:
        return None
    if rule.get("restricts_pickup") and branch["action_kind"] == "pickup":
        raise ValueError(f"Cannot remove a published pickup restriction on {rule['source_name']}")
    if rule.get("steps"):
        raise ValueError(f"A component handoff needs its own reviewed rule for {rule['source_name']}")
    derived = rule.copy()
    if "condition" in branch:
        prior = rule.get("condition")
        if prior and prior != branch["condition"] and not prior.startswith("source-"):
            raise ValueError(f"Conflicting source condition on {rule['source_name']}: {prior}")
        if prior and prior.startswith("source-"):
            derived["condition"] = prior + "-" + branch["condition"]
            derived["condition_names"] = {lang: rule["condition_names"][lang] + " · " + label
                                          for lang, label in branch["condition_names"].items()}
        else:
            derived["condition"] = branch["condition"]
            derived["condition_names"] = branch["condition_names"]
    if branch["stream"] != rule["stream"]:
        for key in ("official_status", "official_category", "official_category_en"):
            derived.pop(key, None)
    if branch["action_kind"] == "pickup":
        if not tracker_url:
            raise ValueError("A reviewed pickup needs the municipality's tracker URL")
        derived.pop("published_handoff", None)
        derived["action_url"] = tracker_url
        derived["pickup_stream"] = branch["pickup_stream"]
    elif rule["action_kind"] != "consult":
        derived["action_url"] = rule["source_url"]
        derived.pop("pickup_stream", None)
        derived.pop("days", None)
    for key in ("action_kind", "stream", "official_status"):
        if key in branch:
            derived[key] = branch[key]
    if "instructions" in branch:
        derived["instructions"] = {lang: note + "\n" + rule["instructions"][lang]
                                   for lang, note in branch["instructions"].items()}
    return derived


def covers_rule(direct, inherited):
    # Keep a default outside the locality, condition, or time span for which
    # a dedicated rule exists. Runtime resolves overlapping scoped selections.
    for field in ("district", "village", "condition"):
        if direct.get(field) and direct[field] != inherited.get(field):
            return False
    if inherited.get("covers_subareas") and not direct.get("covers_subareas"):
        return False
    return (direct.get("effective_from", "") <= inherited.get("effective_from", "")
            and direct.get("effective_to", "9999") >= inherited.get("effective_to", "9999"))


def apply_rule_scopes(data, items, overlays, source_rules, tracker_urls=None, scope_issues=None):
    """Compile from original publisher rows only; derived records cannot grant new scopes."""
    areas = {a["area"]: a for a in overlays}
    item_ids = {i["id"] for i in items}
    # A source heading can be local to a city rather than a searchable item.
    source_ids = item_ids | {row["item"] for rows in source_rules.values() for row in rows}
    facts, scopes = read_scopes(data, item_ids, areas.keys(), source_ids)
    active = {}
    local_sources = {}
    items_by_id = {item["id"]: item for item in items}
    direct = defaultdict(list)
    projected = defaultdict(list)
    for overlay in overlays:
        area = overlay["area"]
        local_sources[area] = local_source_rules(data, area, items_by_id, (tracker_urls or {}).get(area))
        for rule in [*overlay["rules"], *local_sources[area]["authored"], *local_sources[area]["guide"]]:
            direct[area, rule["item"]].append(rule)
    for scope in scopes:
        area = scope["area"]
        kind = scope.get("source_kind", "catalog")
        name, source = scope["source_name"], scope["source_item"]
        if kind == "catalog":
            if area not in active:
                active[area] = source_fingerprints(data, area)
            digests = active[area].get(name, set())
            rules = [r for r in source_rules[area] if r["item"] == source and r.get("source_name") == name]
        else:
            rules = [r for r in local_sources[area][kind] if r["item"] == source and r["source_name"] == name]
            digests = {digest_row(rule) for rule in rules}
        if digests != set(scope["digests"]):
            continue
        digest = next(iter(digests)) if len(digests) == 1 else sha256("\n".join(sorted(digests)).encode()).hexdigest()
        if branch := scope.get("determination"):
            rules = [r for rule in rules if (r := reviewed_branch(rule, branch, (tracker_urls or {}).get(area)))]
        published = False
        for item, values in facts.items():
            if item == source or not scope_matches(values, scope) or ("items" in scope and item not in scope["items"]):
                continue
            for rule in rules:
                if any(covers_rule(local, rule) for local in direct[area, item]):
                    continue
                derived = {**rule, "item": item, "listed": False, "scope_source_item": source, "scope_digest": digest}
                if kind != "catalog":
                    derived["scope_source_kind"] = kind
                if derived in projected[area, item]:
                    continue
                # Distinct reviewed headwords can have overlapping predicates.
                # Preserve scoped alternatives, but demand review of a tie.
                for prior in projected[area, item]:
                    if all(prior.get(k) == derived.get(k) for k in ("district", "village", "condition")) and (
                        prior.get("effective_from", "") <= derived.get("effective_to", "9999")
                        and derived.get("effective_from", "") <= prior.get("effective_to", "9999")
                    ):
                        raise ValueError(f"Overlapping municipal rule scopes for {area}/{item}: "
                                         f"{prior['source_name']} and {name}")
                projected[area, item].append(derived)
                published = True
        if scope_issues is not None and not published and rules:
            scope_issues.append(f"No new binding from reviewed scope: {area}/{kind}/{source}/{name}"
                                f" {sorted(scope['requires'])} {sorted(scope.get('items', []))}")
    for (area, item), rules in sorted(projected.items()):
        # Synthetic publisher headword pickers distinguish two entries originally
        # sharing an ID. A single covered headword is already selected for this
        # physical variant. Keep real conditions and any competing local entries.
        choices = {(r.get("condition"), r.get("source_name")) for r in rules}
        if len(choices) == 1 and not direct[area, item]:
            for row in rules:
                if (re.fullmatch(r"source-[0-9a-f]{12,16}", row.get("condition", ""))
                        and row.get("condition_names", {}).get("zh-Hant-TW") == row["source_name"]):
                    del row["condition"], row["condition_names"]
        areas[area]["rules"].extend(rules)
