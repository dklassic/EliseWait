"""Audit local named evidence against qualified variants in the shared item catalog."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
import tomllib
import unicodedata

from compile_item_catalog import compile_catalog
from municipal_item_catalog import load, records
from municipal_rule_scopes import local_source_rules, read_scopes, scope_matches, source_fingerprints
from shared_items import MATERIAL_SOURCES, digest_row

ROOT = Path(__file__).resolve().parents[1]
ZH = "zh-Hant-TW"
# Strip one explicitly scoped modifier to propose a review. Each match still
# needs the publisher's actual row and all local conditions to be considered.
QUALIFIERS = (
    "不鏽鋼", "鋁合金", "金屬", "鐵製", "鋼製", "鋁製", "銅製", "木製", "紙製", "塑膠", "玻璃", "陶瓷", "矽膠",
    "乾淨", "髒污", "破損", "強化", "非強化", "單一材質", "複合材質", "大型", "小型", "電動", "手動", "充電式", "拋棄式", "一次性",
)
EN_QUALIFIERS = frozenset("steel iron metal wooden plastic glass ceramic silicone clean dirty broken large small electric manual rechargeable disposable".split())
BRACKETS = re.compile(r"^([^()、,，；;/]+)\(([^()]+)\)$")


def normalize(value):
    return " ".join(unicodedata.normalize("NFKC", value).lower().split())


def names(item, lang):
    return {normalize(v) for v in [item["names"][lang], *item["aliases"].get(lang, [])] if v.strip()}


def english_key(term):
    # Use only regular noun endings to recognize 'handcarts' vs 'handcart'.
    return re.sub(r"(?<=[a-z])(?<!s)s$", "", term)


def headwords(terms, lang):
    for term in terms:
        if lang == ZH:
            if match := BRACKETS.fullmatch(term):
                yield match[1].strip(), "parenthetical"
            if leading := re.fullmatch(r"\([^()]+\)([^()、,，；;/]{2,})", term):
                yield leading[1].strip(), "parenthetical"
            for prefix in QUALIFIERS:
                if term.startswith(prefix):
                    rest = term[len(prefix):].lstrip("的")
                    if len(rest) >= 2:
                        yield rest, "qualified-zh"
        else:
            adjective, _, noun = term.partition(" ")
            if adjective in EN_QUALIFIERS and len(noun) >= 3:
                yield english_key(noun), "qualified-en"


def hash_data(obj):
    body = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return sha256(body.encode()).hexdigest()


def discover(items):
    indexes = {lang: defaultdict(set) for lang in (ZH, "en")}
    variants = defaultdict(set)
    for ident, item in items.items():
        for lang in indexes:
            terms = names(item, lang)
            for term in terms:
                indexes[lang][english_key(term) if lang == "en" else term].add(ident)
            for key, kind in headwords(terms, lang):
                variants[(lang, key, ident)].add(kind)
    links = defaultdict(set)
    for (lang, key, target), reasons in variants.items():
        for source in indexes[lang].get(key, []):
            if source != target:
                links[(source, target)].update(reasons)
    return links


# A short material prefix is weaker than a full qualifier, for instance
# 木 in 木瓜. Require corroborating category wording from a publisher that
# actually names the qualified item before generating a candidate this way.
MATERIAL_CATEGORY = {
    "鐵": ("鐵", "金屬"), "鋁": ("鋁", "金屬"), "銅": ("銅", "金屬"),
    "木": ("木",), "紙": ("紙",), "竹": ("竹",), "鋼": ("鋼", "金屬"),
}


def category_links(items, cities):
    by_term = defaultdict(set)
    for ident, item in items.items():
        for term in names(item, ZH):
            by_term[term].add(ident)
    found = set()
    for sources in cities.values():
        for target, rows in sources.items():
            if target not in items:
                continue
            categories = {row.get("official_category", "") for row in rows}
            for term in names(items[target], ZH):
                prefix, rest = term[:1], term[1:]
                markers = MATERIAL_CATEGORY.get(prefix, ())
                if len(rest) < 2 or not any(marker in cat for marker in markers for cat in categories):
                    continue
                found.update((source, target) for source in by_term.get(rest, ()) if source != target)
    return found


def fingerprint_row(row):
    # Photo availability does not change disposal, locality, or official sourcing.
    return hash_data({k: v for k, v in row.items()
                      if k not in {"photos", "source_photos", "thumbnails", "photo_links"}})


def authored_evidence(data, area, items, tracker_url):
    named = defaultdict(list)
    for kind, rows in local_source_rules(data, area, items, tracker_url).items():
        for row in rows:
            named[row["item"]].append({**row, "kind": kind, "digest": digest_row(row)})
    return named


def publisher_key(rule):
    fields = ("source_name", "source_url", "district", "village", "effective_from", "effective_to")
    return tuple(rule.get(key) for key in fields)


def same_publisher_row(rule, projected):
    # A group-member alias may already have had a condition synthesized by
    # qualify_variants(). Check against the same jurisdiction and complete
    # publisher row. The check also pins its raw edition independently below.
    # A quoted conditional branch can change the derived stream or instructions.
    if rule.get("kind", "catalog") != projected.get("scope_source_kind", "catalog"):
        return False
    return publisher_key(rule) == publisher_key(projected)


def publisher_candidates(data, items, direct, groups, lexical):
    """Probe official group headwords and publisher examples in their source city."""
    qualified = defaultdict(set)
    for target, item in items.items():
        for key, _ in headwords(names(item, ZH), ZH):
            qualified[key].add(target)
    # Resolve the qualified item's headword to its reviewed Chinese synonyms,
    # e.g. 日光燈管 and 螢光燈管. A synonym is still just a candidate signal.
    headword_targets = {term: frozenset(targets) for term, targets in qualified.items()}
    for source, target in lexical:
        source_terms = names(items[source], ZH)
        if any(target in headword_targets.get(key, ()) for key in source_terms):
            for term in source_terms:
                qualified[term].add(target)
    cells = defaultdict(lambda: defaultdict(list))
    for area, source_rows in direct.items():
        aliases = defaultdict(set)
        for row in records(load(data / "municipal-items" / (area + ".json"), [])):
            if row["key"].startswith(MATERIAL_SOURCES):
                aliases[row["name"]].update(normalize(v) for v in row.get("aliases", []))
        for row in source_rows:
            source, label = row["item"], row.get("source_name")
            if not label:
                continue
            terms = aliases[label].copy()
            if source in groups:
                terms.update(t.strip() for t in re.split(r"[、,;；與及或]", normalize(label)))
            for target in set().union(*(qualified[t] for t in terms)):
                if source != target:
                    cells[source, target][area].append(row)
    return cells


def audit(root):
    data = root / "data"
    areas = tomllib.loads((data / "areas.toml").read_text())["area"]
    originals = {}
    scope_issues = []
    index, overlays, _, _, groups = compile_catalog(root, areas, publisher_rows=originals, scope_issues=scope_issues)
    all_items = {i["id"]: i for i in index["items"]}
    items = {key: value for key, value in all_items.items() if key not in groups}
    links = discover(items)
    cities = {}
    projected = defaultdict(list)
    named = {}
    counts = {}
    trackers = {a["id"]: a["tracker_url"] for a in areas}
    for area in overlays:
        code = area["area"]
        sources = cities[code] = defaultdict(list)
        all_items.update((i["id"], i) for i in area["local_groups"])
        named[code] = authored_evidence(data, code, all_items, trackers[code])
        for row in area["evidence"]:
            if row.get("scope_source_item"):
                projected[code, row["item"]].append(row)
            else:
                sources[row["item"]].append(row)
        counts[code] = {
            "individuals": len(items),
            "with_direct_named_evidence": sum(i in sources or i in named[code] for i in items),
            "with_projected_evidence": sum((code, i) in projected for i in items),
        }
    for edge in category_links(items, cities):
        if edge not in links:
            links[edge].add("qualified-category")

    # Also audit every actual binding in reverse, so a newly authored scope
    # cannot publish unexpected matches beyond the independent name probes.
    families = []
    claimed = set()
    for (source, target), signals in sorted(links.items()):
        observed = {}
        for code, sources in sorted(cities.items()):
            directory = sources.get(source, [])
            authored = named[code].get(source, [])
            if evidence := [*directory, *authored]:
                matches = [r for r in projected.get((code, target), [])
                           if r["scope_source_item"] == source or any(same_publisher_row(e, r) for e in evidence)]
                observed[code] = observation(evidence, sources.get(target, []), named[code].get(target, []), matches)
                claimed.update((code, fingerprint_row(r)) for r in matches)
        if observed:
            families.append(family(all_items, source, target, signals, observed))

    # Existing members of the same publisher row already generated by the
    # independent physical-item audit need only one review per source edition.
    represented = defaultdict(set)
    for f in families:
        for area in f["areas"]:
            represented[area, f["target"]].update(publisher_key(r) for r in cities[area].get(f["source"], ()))
    group_candidates = publisher_candidates(data, items, originals, groups, links)
    for (source, target), by_area in sorted(group_candidates.items()):
        observed = {}
        for code, candidate_rows in sorted(by_area.items()):
            source_rows = [r for r in candidate_rows if publisher_key(r) not in represented[code, target]]
            # Existing member evidence from this same row already accounted for
            # by the named-rule audit is not a missing qualified binding.
            existing = cities[code].get(target, [])
            uncovered = [r for r in source_rows if not any(same_publisher_row(r, e) for e in existing)]
            if not uncovered:
                continue
            matches = [r for r in projected.get((code, target), [])
                       if r["scope_source_item"] == source and any(same_publisher_row(e, r) for e in uncovered)]
            observed[code] = observation(uncovered, existing, named[code].get(target, []), matches)
            claimed.update((code, fingerprint_row(r)) for r in matches)
        if observed:
            families.append(family(all_items, source, target, ["publisher-example"], observed))
    supplemental = defaultdict(lambda: defaultdict(list))
    for (code, target), rows in projected.items():
        for row in rows:
            if (code, fingerprint_row(row)) not in claimed:
                supplemental[row["scope_source_item"], target][code].append(row)
    for (source, target), by_area in sorted(supplemental.items()):
        observed = {}
        for code, rows in sorted(by_area.items()):
            source_rows = [*cities[code].get(source, []), *named[code].get(source, [])]
            if not all(any(same_publisher_row(e, row) for e in source_rows) for row in rows):
                raise ValueError(f"Missing original publisher evidence for {code}/{source}/{target}")
            observed[code] = observation(source_rows, cities[code].get(target, []), named[code].get(target, []), rows)
        families.append(family(all_items, source, target, ["scope-only"], observed))
    # Starting at every reviewed rule (independently of catalog spellings and
    # of runtime output), examine all physical items in its declared family.
    # Account for explicit target restrictions and failure of each qualifier.
    facts, declarations = read_scopes(data, set(all_items), set(cities), set(all_items))
    physical = physical_candidates(facts, declarations)
    by_pair = {(f["source"], f["target"]): f for f in families}
    witnesses = defaultdict(list)
    for f in families:
        for code, info in f["areas"].items():
            for label in info["source_rows"]:
                witnesses[code, label, f["target"]].append(f)
    for (source, target, code), inspected in sorted(physical.items()):
        related = by_pair.get((source, target))
        # An approved projection of the original row for a split member can
        # already account for this publisher edition through that member.
        source_names = {s["source_name"] for s in inspected}
        proxies = {f["source"] for name in source_names for f in witnesses.get((code, name, target), [])}
        if not (related and code in related["areas"]) and proxies:
            related = by_pair[sorted(proxies)[0], target]
        if related and code in related["areas"]:
            related["areas"][code].setdefault("physical_scopes", []).extend(inspected)
            continue
        evidence = [r for r in [*originals[code], *named[code].get(source, [])]
                    if r["item"] == source and r.get("source_name") in source_names]
        matches = [r for r in projected.get((code, target), []) if r["scope_source_item"] == source
                   and r["source_name"] in source_names]
        info = observation(evidence, cities[code].get(target, []), named[code].get(target, []), matches)
        info["physical_scopes"] = inspected
        if related:
            related["areas"][code] = info
        else:
            related = family(all_items, source, target, ["physical-family"], {code: info})
            families.append(related)
            by_pair[source, target] = related
    for f in families:
        # Pin physical applicability as well as the source text, even when a
        # reviewed allowlist or more specific direct rule prevents publication.
        if any("physical_scopes" in info for info in f["areas"].values()):
            for info in f["areas"].values():
                if "physical_scopes" in info:
                    info["physical_scopes"].sort(key=hash_data)
            f["digest"] = family(all_items, f["source"], f["target"], f["signals"], f["areas"])["digest"]
    for f in families:
        for city, info in f["areas"].items():
            matched_keys = set(info.pop("_projection_keys"))
            others = [r for r in projected.get((city, f["target"]), []) if fingerprint_row(r) not in matched_keys]
            info["other_projection_digest"] = hash_data(sorted(fingerprint_row(r) for r in others)) if others else None
            info["other_projection_sources"] = sorted({r["source_name"] for r in others})
    errors = sorted(scope_issues + audit_declarations(data, originals, named, cities, all_items))
    checks = Counter()
    for f in families:
        for code, info in f["areas"].items():
            for scope in info.get("physical_scopes", []):
                if scope["missing"] or scope["excluded_present"] or scope["unknown_exclusions"]:
                    finding = "qualifier_mismatch"
                elif not scope["within_reviewed_items"]:
                    finding = "outside_reviewed_items"
                elif info["projected"]:
                    finding = "projected"
                elif info["target_has_named_evidence"] or info["other_projection_digest"]:
                    finding = "covered"
                else:
                    finding = "missing"
                    errors.append(f"Eligible item has no local binding: {code}/{scope['source_item']}/{f['target']}")
                checks[finding] += 1
    return {"schema_version": 1, "areas": counts, "families": families, "scope_errors": sorted(errors),
            "physical_scope_checks": dict(sorted(checks.items()))}


def physical_candidates(facts, declarations):
    candidates = defaultdict(list)
    for scope in declarations:
        family_facts = {f for f in scope["requires"] if f.startswith("family:")}
        for target, values in sorted(facts.items()):
            if target == scope["source_item"] or not family_facts <= values:
                continue
            exclusions = set(scope.get("excludes", []))
            candidates[scope["source_item"], target, scope["area"]].append({
                "source_item": scope["source_item"], "source_name": scope["source_name"],
                "source_kind": scope.get("source_kind", "catalog"), "source_digests": sorted(scope["digests"]),
                "required": sorted(scope["requires"]), "excluded": sorted(exclusions),
                "missing": sorted(set(scope["requires"]) - values),
                "excluded_present": sorted(exclusions & values),
                "unknown_exclusions": sorted(e for e in exclusions if e not in values and "without:" + e not in values),
                "within_reviewed_items": "items" not in scope or target in scope["items"],
            })
    return candidates


def audit_declarations(data, originals, named, cities, items):
    source_ids = {r["item"] for rows in originals.values() for r in rows} | set(items)
    facts, scopes = read_scopes(data, set(items), set(cities), source_ids)
    active = {area: source_fingerprints(data, area) for area in {s["area"] for s in scopes
                                                              if s.get("source_kind", "catalog") == "catalog"}}
    issues = []
    for s in scopes:
        area, source, name = s["area"], s["source_item"], s["source_name"]
        kind = s.get("source_kind", "catalog")
        if kind == "catalog":
            rows = [r for r in originals[area] if r["item"] == source and r.get("source_name") == name]
            digests = active[area].get(name, set())
        else:
            rows = [r for r in named[area].get(source, []) if r["kind"] == kind and r["source_name"] == name]
            digests = {r["digest"] for r in rows}
        quote = s.get("determination", {}).get("quote", "")
        if not rows or digests != set(s["digests"]):
            issues.append(f"Withdrawn or changed source: {area}/{kind}/{source}/{name}")
        elif quote and not any(quote in row["instructions"][ZH] for row in rows):
            issues.append(f"Withdrawn conditional branch: {area}/{kind}/{source}/{name}")
        if not any(i != source and scope_matches(f, s) for i, f in facts.items()):
            issues.append(f"No physical item satisfies scope: {area}/{kind}/{source}/{name}")
    return sorted(issues)


def observation(evidence, target_rows, authored, matches):
    return {
        "source_rows": sorted({row["source_name"] for row in evidence if row.get("source_name")}),
        "directory_source_rows": sorted({r["source_name"] for r in evidence if not r.get("kind") and r.get("source_name")}),
        "categories": sorted({row["official_category"] for row in evidence if row.get("official_category")}),
        "target_has_named_evidence": bool(target_rows or authored),
        "target_authored": sorted(row["source_name"] for row in authored),
        "authored_source_rows": [r for r in evidence if r.get("kind")],
        "target_authored_digest": hash_data(sorted(r["digest"] for r in authored)),
        "target_digest": hash_data(sorted(fingerprint_row(r) for r in target_rows)),
        "source_digest": hash_data(sorted(fingerprint_row(r) for r in evidence)),
        "_projection_keys": sorted(fingerprint_row(r) for r in matches),
        "projected": bool(matches),
        "projected_source_rows": sorted({r["source_name"] for r in matches}),
        "projection_digest": hash_data(sorted(fingerprint_row(r) for r in matches)) if matches else None,
    }


def family(items, source, target, signals, observed):
    subject = {"source": source, "target": target, "source_name": items[source]["names"][ZH],
               "target_name": items[target]["names"][ZH]}
    evidence = {area: {k: v for k, v in record.items() if k not in
                       {"_projection_keys", "projected", "projected_source_rows", "projection_digest"}}
                for area, record in observed.items()}
    terms = [sorted(names(items[i], lang)) for i in (source, target) for lang in (ZH, "en")]
    return {**subject, "digest": hash_data([subject, evidence, terms, sorted(signals)]),
            "signals": sorted(signals), "areas": observed}


def review_errors(report, reviews):
    if reviews.get("schema_version") != 1:
        raise ValueError("Unknown scope review file version")
    decisions = {}
    errors = list(report.get("scope_errors", []))
    for row in reviews["decisions"]:
        key = row["source"], row["target"]
        if key in decisions:
            errors.append(f"Duplicate review: {key}")
        decisions[key] = row
    counts = Counter()
    for family_record in report["families"]:
        key = family_record["source"], family_record["target"]
        review = decisions.pop(key, None)
        if not review:
            errors.append(f"Unreviewed candidate: {key}")
            continue
        if review.get("digest") != family_record["digest"]:
            errors.append(f"Review fingerprint changed: {key}")
        reviewed_areas = review["areas"]
        for area in sorted(reviewed_areas.keys() - family_record["areas"].keys()):
            errors.append(f"Withdrawn source in {area}: {key}")
        for area, published in family_record["areas"].items():
            disposition = reviewed_areas.get(area, {})
            status = disposition.get("status")
            if status not in {"accepted", "covered", "direct", "excluded", "insufficient"} or not disposition.get("reason", "").strip():
                errors.append(f"Missing decision or rationale in {area}: {key}")
                continue
            counts[status] += 1
            if status == "direct" and not published["target_has_named_evidence"]:
                errors.append(f"Missing named target evidence in {area}: {key}")
            if status == "covered" and (not published["other_projection_digest"] or
                                        disposition.get("projection_digest") != published["other_projection_digest"]):
                errors.append(f"Missing or changed alternative municipal scope in {area}: {key}")
            if published["projected"] != (status == "accepted"):
                errors.append(f"Scope publication differs from review in {area}: {key} ({status})")
            if status == "accepted" and disposition.get("projection_digest") != published["projection_digest"]:
                errors.append(f"Changed projected source or scope in {area}: {key}")
    errors += [f"Withdrawn candidate: {key}" for key in sorted(decisions)]
    return errors, dict(sorted(counts.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="temporary JSON inventory, written even when --check fails")
    parser.add_argument("--check", action="store_true", help="fail on incomplete, changed or unreviewed outcomes")
    options = parser.parse_args()
    report = audit(ROOT)
    failed = []
    if options.check:
        path = ROOT / "data/rule-scope-reviews.json"
        failed, counts = review_errors(report, json.loads(path.read_text()))
        report.update(decisions=counts, errors=failed)
    options.output.write_text(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2) + "\n")
    if failed:
        raise SystemExit(f"{len(failed)} review errors; see {options.output}")


if __name__ == "__main__":
    main()
