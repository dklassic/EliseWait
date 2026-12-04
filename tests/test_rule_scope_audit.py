from copy import deepcopy
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from audit_rule_scopes import ZH, category_links, discover, physical_candidates, publisher_candidates, review_errors


def item(zh, en, aliases=()):
    return {"names": {ZH: zh, "en": en}, "aliases": {ZH: list(aliases), "en": []}}


class ScopeDiscoveryTests(unittest.TestCase):
    def test_names_generate_candidates_without_any_rule_predicate_or_local_binding(self):
        items = {
            "cart": item("推車", "Handcart", ["手推車"]),
            "iron": item("手推車（鐵製）", "Steel handcarts"),
            "tire": item("手推車輪胎", "Handcart tire"),
            "gloves": item("手套", "Gloves"),
            "glove": item("(棒球、壘球)手套", "Ball glove"),
        }
        links = discover(items)
        self.assertEqual(links["cart", "iron"], {"parenthetical", "qualified-en"})
        self.assertIn(("gloves", "glove"), links)
        self.assertNotIn(("iron", "cart"), links)
        self.assertNotIn(("cart", "tire"), links)

    def test_family_scan_exposes_unlisted_eligible_and_physically_excluded_variants(self):
        facts = {
            "steel": {"family:cart", "part:whole", "material:metal"},
            "new-iron": {"family:cart", "part:whole", "material:metal"},
            "tire": {"family:cart", "part:tire"},
            "pan": {"family:cookware", "part:whole", "material:metal"},
        }
        scopes = [{"area": "city", "source_item": "cart", "source_name": "手推車",
                   "requires": ["family:cart", "part:whole", "material:metal"],
                   "digests": ["source-edition"], "items": ["steel"]}]
        result = physical_candidates(facts, scopes)
        self.assertEqual(len(result), 3)
        self.assertEqual(result["cart", "new-iron", "city"][0]["missing"], [])
        self.assertFalse(result["cart", "new-iron", "city"][0]["within_reviewed_items"])
        self.assertEqual(result["cart", "tire", "city"][0]["missing"], ["material:metal", "part:whole"])

    def test_component_exclusion_requires_positive_evidence_of_absence(self):
        common = {"family:cart", "part:whole", "material:metal"}
        facts = {"iron": common, "mixed": common | {"material:wood"}, "confirmed": common | {"without:material:wood"}}
        scope = {"area": "city", "source_item": "cart", "source_name": "手推車", "digests": ["source-edition"],
                 "requires": ["family:cart", "part:whole"], "excludes": ["material:wood"]}
        candidates = physical_candidates(facts, [scope])
        self.assertEqual(candidates["cart", "iron", "city"][0]["unknown_exclusions"], ["material:wood"])
        self.assertEqual(candidates["cart", "mixed", "city"][0]["excluded_present"], ["material:wood"])
        self.assertEqual(candidates["cart", "confirmed", "city"][0]["unknown_exclusions"], [])

    def test_material_prefix_needs_supporting_category(self):
        items = {"chair": item("椅子", "Chair"), "wood": item("木椅子", "Seat")}
        city = {"wood": [{"official_category": "巨大垃圾"}]}
        self.assertFalse(category_links(items, {"city": city}))
        city["wood"][0]["official_category"] = "廢木材"
        self.assertEqual(category_links(items, {"city": city}), {("chair", "wood")})

    def test_group_headwords_remain_scoped_to_official_row_and_city(self):
        items = {"jar": item("玻璃罐", "Jar"), "broken": item("破損玻璃罐", "Broken jar")}
        evidence = {"item": "glass-group", "source_name": "玻璃杯、玻璃罐"}
        with TemporaryDirectory() as directory:
            found = publisher_candidates(Path(directory), items, {"a": [evidence], "b": []},
                                         {"glass-group": ["jar"]}, discover(items))
        self.assertEqual(dict(found["glass-group", "broken"]), {"a": [evidence]})


class ScopeReviewGateTests(unittest.TestCase):
    def setUp(self):
        self.published = {"target_has_named_evidence": False, "projected": True,
                          "projection_digest": "approved-row", "other_projection_digest": None}
        self.report = {"families": [{"source": "cart", "target": "iron", "digest": "edition",
                                     "areas": {"city": self.published}}]}
        self.decision = {"status": "accepted", "reason": "The city explicitly includes this subtype.",
                         "projection_digest": "approved-row"}
        self.review = {"source": "cart", "target": "iron", "digest": "edition", "areas": {"city": self.decision}}
        self.ledger = {"schema_version": 1, "decisions": [self.review]}

    def test_new_or_withdrawn_city_and_missing_decision_require_review(self):
        self.assertEqual(review_errors(self.report, self.ledger), ([], {"accepted": 1}))
        self.report["families"][0]["areas"]["new-city"] = deepcopy(self.published)
        self.review["areas"]["withdrawn-city"] = self.decision
        errors, _ = review_errors(self.report, self.ledger)
        self.assertTrue(any("new-city" in e for e in errors))
        self.assertTrue(any("withdrawn-city" in e for e in errors))

    def test_stale_fingerprint_and_changed_published_branch_fail_independently(self):
        self.review["digest"] = "old edition"
        self.published["projection_digest"] = "different-handoff"
        errors, _ = review_errors(self.report, self.ledger)
        self.assertEqual(len(errors), 2)
        self.decision["status"] = "excluded"
        self.assertTrue(any("publication differs" in e for e in review_errors(self.report, self.ledger)[0]))

    def test_existing_direct_evidence_and_alternative_projection_are_verified(self):
        self.published["projected"] = False
        self.decision["status"] = "direct"
        self.assertTrue(review_errors(self.report, self.ledger)[0])
        self.published["target_has_named_evidence"] = True
        self.assertFalse(review_errors(self.report, self.ledger)[0])
        self.decision["status"] = "covered"
        self.assertTrue(review_errors(self.report, self.ledger)[0])
        self.published["other_projection_digest"] = "approved-row"
        self.assertFalse(review_errors(self.report, self.ledger)[0])
