from copy import deepcopy
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import tomllib
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from compile_item_catalog import compile_catalog
from municipal_rule_scopes import apply_rule_scopes, local_source_rules
from shared_items import digest_row


class RuleScopesTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = Path(self.temp.name)
        (self.data / "rule-scopes").mkdir()
        (self.data / "municipal-items").mkdir()
        self.row = {"name": "推車", "key": "42", "instructions": "請洽清潔隊"}
        self.write_rows([self.row])
        self.fingerprint = digest_row(self.row)
        self.properties = self.data / "item-properties.toml"
        self.properties.write_text("""
[forms]
steel = {family=["cart"], material=["metal"], part=["whole"], without=["material:wood"]}
tire = {family=["cart"], material=["rubber"], part=["tire"]}
wood = {family=["cart"], material=["wood"], part=["whole"]}
unknown = {family=["cart"], part=["whole"]}
pot = {family=["pot"], material=["metal"], part=["whole"]}
""")
        self.review = f'''
[[scope]]
area = "taoyuan"
source_item = "cart"
source_name = "推車"
digests = ["{self.fingerprint}"]
requires = ["family:cart", "part:whole", "material:metal"]
'''
        self.rule = {"item": "cart", "source_name": "推車", "source_url": "https://example.gov.tw",
                     "stream": "recycling", "action_kind": "consult", "listed": True,
                     "instructions": {"en": "Arrange collection.", "zh-Hant-TW": "請洽清潔隊"},
                     "published_handoff": True, "restricts_pickup": True,
                     "effective_from": "2026-01-01", "covers_subareas": True}

    def write_rows(self, rows):
        (self.data / "municipal-items/taoyuan.json").write_text(json.dumps(rows))

    def project(self, rules, originals=None):
        (self.data / "rule-scopes/review.toml").write_text(self.review)
        items = [{"id": i, "names": {"zh-Hant-TW": "推車" if i == "cart" else i}} for i in ["cart", "steel", "tire", "wood", "unknown", "pot"]]
        area = {"area": "taoyuan", "rules": deepcopy(rules)}
        other = {"area": "taipei", "rules": [self.rule.copy()]}
        original = {"taoyuan": deepcopy(rules if originals is None else originals), "taipei": other["rules"]}
        apply_rule_scopes(self.data, items, [area, other], original, {"taoyuan": "https://example.gov.tw/stops"})
        self.assertEqual(other["rules"], [self.rule])
        return [r for r in area["rules"] if r.get("scope_source_item")]

    def test_source_scope_keeps_full_rule_and_requires_every_fact(self):
        district = {**self.rule, "district": "甲區", "village": "乙里", "condition": "oversize",
                    "effective_to": "2026-12-31", "days": [1, 4], "steps": [{"label": "手把"}]}
        self.assertEqual(self.project([district]), [{**district, "item": "steel", "listed": False,
            "scope_source_item": "cart", "scope_digest": self.fingerprint}])
        self.assertEqual(self.project([district], originals=[]), [])

    def test_changed_removed_or_new_same_headword_evidence_invalidates_scope(self):
        for records in ([], [{**self.row, "instructions": "修訂"}], [self.row, {**self.row, "key": "43"}]):
            with self.subTest(records=records):
                self.write_rows(records)
                self.assertEqual(self.project([self.rule]), [])

    def test_direct_city_rule_wins_without_suppressing_default_in_other_scope(self):
        for extra, still_needed in (({}, False), ({"condition": "broken"}, True),
                                    ({"district": "甲區"}, True), ({"effective_to": "2026-03-01"}, True)):
            with self.subTest(extra=extra):
                specific = {**self.rule, "item": "steel", **extra}
                self.assertEqual(bool(self.project([self.rule, specific])), still_needed)

    def test_exclusion_with_unknown_material_stays_unresolved(self):
        self.review = self.review.replace('requires = ["family:cart", "part:whole", "material:metal"]',
                                           'requires = ["family:cart", "part:whole"]\nexcludes = ["material:wood"]')
        self.assertEqual([r["item"] for r in self.project([self.rule])], ["steel"])

    def test_unqualified_scope_rejected(self):
        self.review = self.review.replace('requires = ["family:cart", "part:whole", "material:metal"]',
                                          'requires = ["material:metal"]')
        with self.assertRaisesRegex(ValueError, "Unqualified"):
            self.project([self.rule])

    def test_reviewed_branch_changes_only_the_quoted_local_instructions(self):
        self.review += """
[scope.determination]
quote = "沾油者裝袋交垃圾車"
stream = "general"
action_kind = "pickup"
pickup_stream = "general"
instructions = { zh-Hant-TW = "這項物品請交垃圾車。", en = "Use the garbage truck." }
"""
        restricted = {**self.rule, "district": "甲區", "instructions": {
            "zh-Hant-TW": "沾油者裝袋交垃圾車", "en": "Bag oily items for the garbage truck."}}
        with self.assertRaisesRegex(ValueError, "pickup restriction"):
            self.project([restricted])
        district = {**restricted, "restricts_pickup": False, "official_status": "可回收",
                    "official_category": "金屬", "official_category_en": "Metal"}
        derived, = self.project([self.rule, district])
        self.assertEqual(derived["district"], "甲區")
        self.assertEqual((derived["stream"], derived["action_kind"], derived["pickup_stream"]),
                         ("general", "pickup", "general"))
        self.assertEqual(derived["instructions"]["en"], "Use the garbage truck.\nBag oily items for the garbage truck.")
        self.assertEqual(derived["source_url"], district["source_url"])
        self.assertEqual(derived["action_url"], "https://example.gov.tw/stops")
        for field in ("official_status", "official_category", "official_category_en", "published_handoff"):
            self.assertNotIn(field, derived)

    def test_wrong_source_clause_cannot_authorize_a_determination(self):
        self.review += """
[scope.determination]
quote = "全然不同的指引"
stream = "general"
action_kind = "consult"
"""
        self.assertEqual(self.project([self.rule]), [])
        self.review += 'pickup_stream = "general"'
        with self.assertRaisesRegex(ValueError, "Invalid reviewed source branch"):
            self.project([self.rule])

    def test_source_condition_and_reviewed_branches_remain_distinct(self):
        scope = self.review[self.review.index("[[scope]]"):]
        branch = """
[scope.determination]
quote = "請洽清潔隊"
stream = "check"
action_kind = "consult"
condition = "broken"
condition_names = { zh-Hant-TW = "損壞", en = "Broken" }
"""
        self.review += branch + scope + branch.replace("broken", "usable").replace("Broken", "Usable").replace("損壞", "可使用")
        source = {**self.rule, "condition": "source-23",
                  "condition_names": {"en": "Transport cart", "zh-Hant-TW": "推車"}}
        variants = self.project([source])
        self.assertEqual({r["condition"] for r in variants}, {"source-23-broken", "source-23-usable"})
        self.assertEqual({r["condition_names"]["en"] for r in variants}, {"Transport cart · Broken", "Transport cart · Usable"})
        with self.assertRaisesRegex(ValueError, "Conflicting source condition"):
            self.project([{**source, "condition": "clean"}])

    def test_review_subset_validates_the_selected_items_still_satisfy_the_facts(self):
        self.review += 'items = ["steel"]\n'
        self.assertEqual([r["item"] for r in self.project([self.rule])], ["steel"])
        self.review = self.review.replace('items = ["steel"]', 'items = ["tire"]')
        with self.assertRaisesRegex(ValueError, "do not satisfy"):
            self.project([self.rule])

    def test_authored_rule_and_listed_guide_keep_their_municipal_scope(self):
        (self.data / "rules").mkdir()
        path = self.data / "rules/taoyuan.toml"
        path.write_text("""
covers_subareas = true
[[rule]]
item = "cart"
effective_from = 2026-01-01
effective_to = 2026-12-31
district = "甲區"
stream = "general"
action_kind = "pickup"
action_url = "https://example.gov.tw/stops"
source_url = "https://example.gov.tw/rule"
instructions = { zh-Hant-TW = "請交垃圾車", en = "Use the garbage truck." }
""")
        (self.data / "sorting-guides").mkdir()
        (self.data / "sorting-guides/taoyuan.toml").write_text("""
verdicts_from = 2026-02-01
[[choice]]
id = "cart-choice"
label = { zh-Hant-TW = "搬運推車", en = "Transport carts" }
guidance = { zh-Hant-TW = "請交回收車", en = "Use the recycling truck." }
source_url = "https://example.gov.tw/guide"
stream = "recycling"
listed_items = ["cart"]
match_tags = ["metal"]
""")
        original = self.review
        item = {"cart": {"names": {"zh-Hant-TW": "推車"}}}
        local = local_source_rules(self.data, "taoyuan", item, "https://example.gov.tw/stops")
        for kind, rows in local.items():
            row, = rows
            self.review = (original.replace('area = "taoyuan"', 'area = "taoyuan"\nsource_kind = "' + kind + '"')
                           .replace(self.fingerprint, digest_row(row))
                           .replace('source_name = "推車"', 'source_name = "' + row["source_name"] + '"'))
            result, = self.project([])
            self.assertEqual(result, {**row, "item": "steel", "listed": False, "scope_source_kind": kind,
                "scope_source_item": "cart", "scope_digest": digest_row(row)})
            self.assertEqual(result["pickup_stream"], result["stream"])
            self.assertTrue(result["covers_subareas"])
            self.assertEqual(result["effective_from"], "2026-01-01" if kind == "authored" else "2026-02-01")
        # An edited jurisdiction, date or handoff requires fresh approval.
        self.review = (original.replace('area = "taoyuan"', 'area = "taoyuan"\nsource_kind = "authored"')
                       .replace(self.fingerprint, digest_row(local["authored"][0])))
        path.write_text(path.read_text().replace("甲區", "乙區"))
        self.assertEqual(self.project([]), [])

    def test_dormant_declaration_and_contradictory_facts_are_detected(self):
        (self.data / "rule-scopes/review.toml").write_text(self.review)
        direct = {**self.rule, "item": "steel"}
        area = {"area": "taoyuan", "rules": [self.rule, direct]}
        items = [{"id": i} for i in ("cart", "steel", "wood", "unknown", "pot", "tire")]
        issues = []
        apply_rule_scopes(self.data, items, [area], {"taoyuan": [self.rule, direct]}, scope_issues=issues)
        self.assertEqual(len(issues), 1)
        self.assertIn("No new binding", issues[0])
        self.assertEqual(area["rules"], [self.rule, direct])
        self.properties.write_text(self.properties.read_text().replace('without=["material:wood"]', 'without=["material:metal"]'))
        with self.assertRaisesRegex(ValueError, "Contradictory physical facts"):
            self.project([self.rule])

    def test_kaohsiung_foam_lookup_keeps_soiling_exceptions_and_known_clean_verdict(self):
        areas = tomllib.loads((ROOT / "data/areas.toml").read_text())["area"]
        _, overlays, _, _, _ = compile_catalog(ROOT, areas)
        rows = next(o["evidence"] for o in overlays if o["area"] == "kaohsiung")
        for item in ("packing-foam", "municipal-40a144faf5ea6aa88212"):
            branches = {r["condition"]: r for r in rows if r["item"] == item
                        and r.get("scope_source_item") == "municipal-4bf4c4477b4829185949"}
            self.assertEqual(set(branches), {"cleanable", "heavily-soiled"})
            self.assertEqual(branches["cleanable"]["stream"], "recycling")
            self.assertEqual(branches["heavily-soiled"]["pickup_stream"], "general")
        clean, = [r for r in rows if r["item"] == "municipal-725e639384cf7ea59e9f"
                  and r.get("scope_source_item") == "municipal-4bf4c4477b4829185949"]
        self.assertNotIn("condition", clean)
        self.assertEqual(clean["stream"], "recycling")

    def test_compiled_handcart_classification_and_original_bookmarks(self):
        areas = tomllib.loads((ROOT / "data/areas.toml").read_text())["area"]
        index, overlays, history, _, _ = compile_catalog(ROOT, areas)
        steel = "municipal-850aa6f0a0838b843bca"
        base = "ntpc-handcart"
        items = {i["id"]: i for i in index["items"]}
        self.assertEqual(items[steel]["names"]["zh-Hant-TW"], "手推車(鐵製)")
        self.assertIn("鐵製手推車", items[steel]["aliases"]["zh-Hant-TW"])
        self.assertIn(base, items)
        self.assertNotIn(steel, history["redirects"])
        rows = {o["area"]: o["evidence"] for o in overlays}
        source, = [r for r in rows["new-taipei"] if r["item"] == base]
        projected, = [r for r in rows["new-taipei"] if r["item"] == steel]
        self.assertEqual(projected, {**source, "item": steel, "listed": False,
                                    "scope_source_item": base, "scope_digest":
                                    "ddf6847efd468bec2240c9fadd6911b1c92d8de87a33c74339b073bb0b1314d8"})
        self.assertEqual((projected["official_status"], projected["official_category"]), ("可回收", "其他廢金屬"))
        self.assertIn("約定時間收運", projected["instructions"]["zh-Hant-TW"])
        self.assertTrue(projected["restricts_pickup"])
        taipei, = [r for r in rows["taipei"] if r["item"] == steel]
        self.assertNotIn("condition", taipei)
        self.assertEqual(taipei["source_name"], "手推車、推車")
        self.assertIn("約定時間收運", taipei["instructions"]["zh-Hant-TW"])
        tire, = [r for r in rows["new-taipei"] if r["item"] == "ntpc-handcart-tire"]
        self.assertEqual(tire["official_status"], "不可回收")
        taoyuan, = [r for r in rows["taoyuan"] if r["item"] == steel]
        self.assertNotIn("scope_source_item", taoyuan)
        self.assertIn("布、塑膠類或輪胎分離", taoyuan["instructions"]["zh-Hant-TW"])
