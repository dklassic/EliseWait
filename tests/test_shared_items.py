import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import tomllib
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from municipal_item_catalog import build_municipal_overlay, item_id, name_index
from new_taipei_catalog import LANG, build_overlay
from shared_items import build_shared_items, digest_row, identity, pending_id


def write_json(root, name, value):
    path = root / "data" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False))


class SharedItemsTests(unittest.TestCase):
    def test_merged_directory_alias_keeps_reviewed_example_name(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "data").mkdir()
            (root / "data/shared-guide-members.toml").write_text(
                '[examples]\nfoam-box = ["保麗龍冰品箱", "Foam frozen-dessert box"]\n')
            (root / "data/shared-item-review.toml").write_text(
                '[redirects]\nice-box = "foam-box"\n')
            listed = identity("ice-box", "冰品盒", "Ice box")
            areas = [{"area": "taichung", "items": [listed], "rules": []}]
            items, links = build_shared_items(root, [], areas)
            self.assertEqual(links["ice-box"], "foam-box")
            self.assertEqual(items[0]["names"][LANG], "保麗龍冰品箱")
            self.assertIn("冰品盒", items[0]["aliases"][LANG])

    def test_group_evidence_is_reviewed_for_one_source_edition_and_city(self):
        source = {"key": "feed-10", "name": "塑膠容器（可以回收的）", "category": "塑膠",
                  "instructions": "鮮奶等飲品之塑膠瓶", "classification": "recycling",
                  "url": "https://example.gov.tw/items"}
        group = identity("local-group", source["name"], "Accepted plastic containers")
        group["aliases"][LANG] = ["鮮奶"]
        milk = identity("bottle", "塑膠牛奶瓶", "Plastic milk bottle")
        rule = {"item": "local-group", "source_name": source["name"], "published_handoff": True}
        with TemporaryDirectory() as folder:
            root = Path(folder)
            write_json(root, "municipal-items/yilan.json", [source])
            (root / "data/shared-guide-members.toml").write_text(
                f'[yilan.feed-10]\ndigest = "{digest_row(source)}"\nitems = ["bottle"]\n')
            for revision, expected in ((source, True), ({**source, "classification": "other"}, False)):
                write_json(root, "municipal-items/yilan.json", [revision])
                areas = [{"area": "yilan", "rules": [rule.copy()], "items": [group]},
                         {"area": "taipei", "rules": [], "items": []}]
                items, _ = build_shared_items(root, [milk], areas)
                self.assertEqual([item["id"] for item in items], ["bottle"])
                self.assertEqual(areas[0]["local_groups"], [group])
                self.assertNotIn("鮮奶", items[0]["aliases"][LANG])
                projected = [r for r in areas[0]["rules"] if r["item"] == "bottle"]
                self.assertEqual(bool(projected), expected)
                if projected:
                    self.assertNotIn("published_handoff", projected[0])
                self.assertEqual(areas[1]["rules"], [])

    def test_split_preserves_group_and_scopes_member_evidence_to_the_reviewed_edition(self):
        group = identity("tableware", "杯與碗", "Cup and bowl")
        group["aliases"][LANG] = ["玻璃杯"]
        cup = identity("cup", "玻璃杯", "Glass cup")
        row = {"key": "table-glass", "name": "杯與碗", "instructions": "請分開包裝"}
        rule = {"item": "tableware", "source_name": "杯與碗", "district": "甲區",
                "condition": "broken", "published_handoff": True}
        bowl = {"names": {LANG: "玻璃碗", "en": "Glass bowl"}, "tags": ["glass"]}
        plan = {"groups": {"tableware": {"members": ["cup", "bowl"], "sources": {
            "taipei": [{"name": row["name"], "digest": digest_row(row)}]}}},
                "new_items": {"bowl": bowl}}
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for rows, expected in (([row], True), ([{**row, "instructions": "修訂"}], False),
                                   ([row, {**row, "key": "changed", "instructions": "其他情形"}], False)):
                write_json(root, "municipal-items/taipei.json", rows)
                areas = [{"area": "taipei", "items": [group], "rules": [rule.copy()]},
                         {"area": "taichung", "items": [group], "rules": [rule.copy()]}]
                items, redirects = build_shared_items(root, [group, cup], areas, plan)
                self.assertEqual({i["id"] for i in items}, {"tableware", "cup", "bowl"})
                self.assertEqual(redirects, {})
                self.assertEqual(areas[1]["rules"], [rule])
                children = [r for r in areas[0]["rules"] if r["item"] != group["id"]]
                self.assertEqual({r["item"] for r in children}, {"cup", "bowl"} if expected else set())
                for child in children:
                    self.assertEqual((child["district"], child["condition"]), ("甲區", "broken"))
                    self.assertNotIn("published_handoff", child)
                self.assertIn(rule, areas[0]["rules"])

    def test_pending_source_names_do_not_publish_local_instructions_before_review(self):
        name = "未審物品"
        provisional = pending_id(name)
        with TemporaryDirectory() as folder:
            root = Path(folder)
            write_json(root, "snapshots/new-taipei-recycling-items.json", {"records": [
                {"name": name, "classification": "廢紙", "instructions": "僅新北的指示"}]})
            (root / "data/shared-item-tags.toml").write_text('[category_tags]\n"廢紙" = []\n')
            area = {"area": "new-taipei", "coverage": {"pending": [name]}, "items": [], "rules": []}
            items, _ = build_shared_items(root, [], [area])
            self.assertEqual([(i["id"], i["tags"], i.get("materials", [])) for i in items], [(provisional, ["directory-item"], [])])
            self.assertEqual(area["rules"], [])
            first = identity("reviewed", "審訂物品", "Reviewed object")
            secondary = identity("conditional", "另一適用物品", "Other applicable object")
            write_json(root, "new-taipei-items/items.json", {name: {"id": "reviewed", "also_ids": ["conditional"]}})
            area = {"area": "new-taipei", "items": [first, secondary],
                    "rules": [{"item": i["id"], "source_name": name} for i in [first, secondary]]}
            _, links = build_shared_items(root, [], [area])
            self.assertEqual(links[provisional], "reviewed")

    def test_published_individual_preserves_its_city_row_when_a_group_shares_its_alias(self):
        name = "燈具"
        original = item_id({"name": name}, {})
        individual = identity(original, name, "Light fixture")
        group = identity("ntpc-ceiling-light-or-light-fixture", "吸頂燈、燈飾、燈具", "Ceiling lights and fixtures")
        group["aliases"][LANG] = [name]
        history = {original: individual}
        self.assertEqual(item_id({"name": name}, name_index([group], history)), original)
        named = identity("light-fixture", name, "Light fixture")
        self.assertEqual(item_id({"name": name}, name_index([group, named], history)), named["id"])

    def test_new_exact_primary_spelling_preserves_old_municipal_bookmark(self):
        name = "獨特物品"
        old = item_id({"name": name}, {})
        with TemporaryDirectory() as folder:
            root = Path(folder)
            write_json(root, "shared-item-identities.json", {"items": {old: {"names": {LANG: name}}}})
            first = identity("new", name, "An object")
            items, links = build_shared_items(root, [first], [])
            self.assertEqual(links, {old: "new"})
            self.assertEqual(len(items), 1)
            _, links = build_shared_items(root, [first, identity("another", name, "Another object")], [])
            self.assertEqual(links, {})

    def test_current_catalog_materials_local_groups_and_reviewed_merges(self):
        areas = tomllib.loads((ROOT / "data/areas.toml").read_text())["area"]
        base = [tomllib.loads(path.read_text()) for path in sorted((ROOT / "data/items").glob("*.toml"))]
        ntpc = build_overlay(ROOT, base, next(a for a in areas if a["id"] == "new-taipei"))
        known = {i["id"]: i for i in [*base, *ntpc["items"]]}
        names = name_index(known.values())
        overlays = [ntpc] + [build_municipal_overlay(ROOT, a, known, names, {}, {})
                             for a in areas if a["id"] != "new-taipei"]
        items, links = build_shared_items(ROOT, base, overlays)
        shared = {i["id"]: i for i in items}
        # Only qualified physical objects inherit a material stream. The same
        # words occur on durable meal boxes, whole windows and mixed utensils.
        known_forms = {
            "formed-plastic-packaging": [
                "municipal-0f7a91fa360523ea2024", "municipal-28337056045727a18021",
                "municipal-37c312714aedbba46b39", "municipal-d183f9e8e2161107f2dd",
            ],
            "plain-paper": ["municipal-1307d9b76e1ea00c48ef", "municipal-9dc8b0a0433cf6367994"],
            "metal-wares": ["municipal-9f13633c250a1df08f8d", "municipal-c5a54bb410718beed15e"],
            "metal-stock": ["municipal-3e7021f2ddc061298ff3", "municipal-f046f92f88aa1c8f9c37"],
            "small-appliances": ["ntpc-electric-facial-cleanser", "ntpc-electric-food-mixer",
                                 "ntpc-handheld-usb-fan", "ntpc-massage-gun", "ntpc-neck-massage-pillow",
                                 "ntpc-submersible-aquarium-pump"],
        }
        for tag, ids in known_forms.items():
            for ident in ids:
                self.assertIn(tag, shared[ident]["tags"], ident)
        for tag, ident in [
            ("formed-plastic-packaging", "ntpc-microwaveable-or-freezer-safe-plastic-meal-box"),
            ("plain-paper", "ntpc-laminated-paper"), ("metal-wares", "municipal-4ae2bb8b552c7b2859ea"),
            ("metal-stock", "municipal-1677e5e91020f89f5860"), ("wearable-clothes", "ntpc-pajamas"),
            ("small-appliances", "municipal-b07933d8043a2bd18cec"),
        ]:
            self.assertNotIn(tag, shared[ident]["tags"], ident)
        flyer = shared["municipal-9dc8b0a0433cf6367994"]
        self.assertIn("Uncoated paper", flyer["names"]["en"])
        self.assertIn("廣告傳單", flyer["aliases"][LANG])
        taipei = next(area for area in overlays if area["area"] == "taipei")
        for area, handoff in [(ntpc, "專用垃圾袋"), (taipei, "小家電請交由資源回收車")]:
            named = next(r for r in area["rules"] if r["item"] == "ntpc-handheld-usb-fan")
            self.assertIn(handoff, named["instructions"][LANG])
            self.assertIn("電池", named["instructions"][LANG])
        self.assertEqual(shared["mattress"]["names"]["en"], "Mattress")
        self.assertEqual(links["municipal-c6a5d050f13ec65b4da5"], "mattress")
        self.assertEqual(links["ntpc-trousers"], "trousers")
        self.assertIn("ntpc-led-desk-lamp", shared)
        self.assertIn("ntpc-desk-lamp", shared)
        self.assertIn("坐墊", shared["ntpc-seat-pad"]["aliases"][LANG])
        vocabulary = tomllib.loads((ROOT / "data/item-tags.toml").read_text())
        for i in items:
            self.assertTrue(i["tags"] or i.get("materials"), i["id"])
            self.assertLessEqual(set(i["tags"]), vocabulary["tags"].keys())
            self.assertLessEqual(set(i.get("materials", [])), vocabulary["materials"].keys())
        self.assertTrue(all("chemical-products" not in i["tags"] for i in items if "塑膠水管" in i["names"][LANG]))
        tainan = next(a for a in overlays if a["area"] == "tainan")
        group = next(i for i in tainan["local_groups"] if "智慧回收機" in i["names"][LANG])
        self.assertNotIn(group["id"], shared)
        machine = [r for r in tainan["rules"] if r["source_name"] == group["names"][LANG]]
        self.assertEqual({r["item"] for r in machine}, {group["id"]})
        self.assertTrue(any(i["names"][LANG] == "PP 手搖杯" for i in items))
        self.assertNotIn("鮮奶", shared["plastic-milk-bottle"]["aliases"][LANG])
