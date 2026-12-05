import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from municipal_item_catalog import build_municipal_overlay, qualified_handoff

AREA = {"id": "taoyuan", "tracker_url": "https://example.org/trucks"}
HOST = "https://recycle.tyoem.gov.tw"


class MunicipalVariantTests(unittest.TestCase):
    def build(self, rows):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / "data"
            (data / "municipal-items").mkdir(parents=True)
            (data / "weekly").mkdir()
            (data / "municipal-items/taoyuan.json").write_text(json.dumps(rows))
            health = {url: {"status": "ok"} for row in rows for url in row["photos"]}
            (data / "weekly/municipal-photos-taoyuan.json").write_text(json.dumps(health))
            return build_municipal_overlay(root, AREA, {}, {}, {}, {"taoyuan": {"inline": True}})

    def row(self, key, **extra):
        return {"key": key, "name": "電動拌料機", "name_en": "Electric mixer", "category": "廢電子電器",
                "classification": "recycling", "handoff": "recycling", "instructions": "交給回收車。",
                "instructions_en": "Give it to the recycling truck.", "url": HOST + "/page/" + key,
                "photos": [HOST + "/img/" + key + ".jpg"], **extra}

    def test_equivalent_publisher_entries_keep_their_sources_and_photos(self):
        link = {"label": "地點", "url": HOST + "/where"}
        rows = [self.row("442", source_links=[link]), self.row("478", source_links=[link])]
        overlay = self.build(rows)
        self.assertEqual(overlay["source_count"], 2)
        rule, = overlay["rules"]
        self.assertNotIn("condition", rule)
        self.assertEqual(rule["pickup_stream"], "recycling")
        self.assertEqual([p["url"] for p in rule["photos"]], [r["photos"][0] for r in rows])
        self.assertTrue(all(p["inline"] for p in rule["photos"]))
        self.assertEqual(rule["source_url"], rows[0]["url"])
        self.assertEqual({l["url"] for l in rule["source_links"]}, {link["url"], rows[1]["url"]})

    def test_separate_parts_keep_their_own_receiving_trucks(self):
        steps = [
            {"label": {"zh-Hant-TW": "紗網", "en": "Screen"}, "action_kind": "pickup", "pickup_stream": "general"},
            {"label": {"zh-Hant-TW": "鋁框", "en": "Frame"}, "action_kind": "pickup", "pickup_stream": "recycling"},
        ]
        source = self.row("frame", handoff=None, steps=steps)
        rule, = self.build([source])["rules"]
        self.assertEqual((rule["action_kind"], rule["steps"]), ("components", steps))
        self.assertNotIn("pickup_stream", rule)
        with self.assertRaisesRegex(ValueError, "Mixed single and component handoffs"):
            self.build([{**source, "handoff": "recycling"}])

    def test_distinct_advice_or_scope_retains_distinguishable_choices(self):
        rows = [self.row("a"), self.row("b", handoff="general", instructions="交給垃圾車。",
                                       instructions_en="Give it to the garbage truck."),
                self.row("c", district_rules=[{"districts": ["中壢區"], "instructions": "先洽清潔隊。"}])]
        rules = self.build(rows)["rules"]
        general = [r for r in rules if "district" not in r]
        self.assertEqual(len(general), 3)
        self.assertEqual(len({r["condition"] for r in general}), 3)
        for lang in ["zh-Hant-TW", "en"]:
            self.assertEqual(len({r["condition_names"][lang] for r in general}), 3)
        regional, = [r for r in rules if r.get("district")]
        self.assertEqual(regional["district"], "中壢區")
        self.assertEqual(regional["condition"], general[2]["condition"])

    def test_only_explicit_handoff_constraints_qualify(self):
        for text in ("詳情請洽詢清潔隊。", "垃圾車、資源回收車路線查詢。", "請將紙箱壓平。"):
            self.assertFalse(qualified_handoff(text), text)
        for text in ("家戶玻璃請先聯絡清潔隊，由專車收運。", "應自行委託合格清除業者。",
                     "外殼交付給清潔隊回收車，膠捲交給垃圾車。"):
            self.assertTrue(qualified_handoff(text), text)

    def test_required_specialist_and_refusal_stay_in_their_source_scope(self):
        rows = [
            self.row("specialist", name="擋風玻璃", handoff=None,
                     instructions="為事業廢棄物，請自行委託合法的清除處理業者清運處理。"),
            self.row("optional", name="大型家電", handoff=None,
                     instructions="為大型電子電器，優先交由經銷商逆向回收，或可洽清潔隊約定收運。"),
            self.row("district", name="滅火器", handoff=None,
                     instructions="花壇鄉、芬園鄉不收運，其餘鄉鎮市民眾請電洽清潔隊詢問。",
                     district_rules=[{"districts": ["花壇鄉", "芬園鄉"], "classification": "recycling",
                                      "instructions": "花壇鄉、芬園鄉不收運。請優先交由生產或販賣業者逆向回收。"}])]
        rules = self.build(rows)["rules"]
        self.assertEqual({(r["source_name"], r.get("district")) for r in rules if r.get("restricts_pickup")},
                         {("擋風玻璃", None), ("滅火器", "花壇鄉"), ("滅火器", "芬園鄉")})
        self.assertTrue(next(r for r in rules if r["source_name"] == "大型家電")["published_handoff"])

    def test_published_township_classification_and_nonrecyclable_ceramics(self):
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data/municipal-items"
            data.mkdir(parents=True)
            source = json.loads((root / "data/municipal-items/changhua.json").read_text())["records"]
            names = {"便條紙、便利貼", "茶包"}
            (data / "changhua.json").write_text(json.dumps([r for r in source if r["name"] in names]))
            rules = build_municipal_overlay(Path(tmp), {**AREA, "id": "changhua"}, {}, {}, {}, {})["rules"]
        notes = {r.get("district"): r for r in rules if r["source_name"] == "便條紙、便利貼"}
        self.assertEqual((notes["田尾鄉"]["stream"], notes["田尾鄉"]["pickup_stream"]), ("recycling", "recycling"))
        self.assertEqual((notes["彰化市"]["stream"], notes["彰化市"]["pickup_stream"]), ("general", "general"))
        tea = next(r for r in rules if r["source_name"] == "茶包" and r.get("district") == "田尾鄉")
        self.assertEqual((tea["stream"], tea["action_kind"]), ("check", "consult"))
        taipei = build_municipal_overlay(root, {**AREA, "id": "taipei"}, {}, {}, {}, {})["rules"]
        names = {"陶瓷花瓶、陶瓷花盆、陶瓷盆栽、陶瓷碗盤", "陶/砂鍋"}
        ceramics = [r for r in taipei if r["source_name"] in names]
        self.assertEqual({r["source_name"] for r in ceramics}, names)
        self.assertTrue(all((r["stream"], r["action_kind"], r["pickup_stream"])
                            == ("general", "pickup", "recycling") for r in ceramics))

    def test_real_mixer_and_different_range_hood_entries(self):
        root = Path(__file__).resolve().parents[1]
        mixers = build_municipal_overlay(root, AREA, {}, {}, {}, {})["rules"]
        mixer, = [r for r in mixers if r["source_name"] == "電動拌料機"]
        self.assertNotIn("condition", mixer)
        self.assertEqual(len(mixer["photos"]), 2)
        taipei = build_municipal_overlay(root, {**AREA, "id": "taipei"}, {}, {}, {}, {})["rules"]
        hood = [r for r in taipei if r["source_name"] == "抽油煙機"]
        self.assertEqual(len(hood), 2)
        for lang in ["zh-Hant-TW", "en"]:
            self.assertEqual(len({r["condition_names"][lang] for r in hood}), 2)

    def test_reviewed_english_tracks_the_publisher_text_and_township_branch(self):
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data/municipal-items"
            data.mkdir(parents=True)
            for area, name in [("taichung", "磚頭"), ("changhua", "其他鞋類(非布鞋)")]:
                published = root / "data/municipal-items"
                row = next(r for r in json.loads((published / f"{area}.json").read_bytes())["records"]
                           if r["name"] == name)
                source = data / f"{area}.json"
                source.write_text(json.dumps([row]))
                translations = f"{area}-instructions-en.json"
                (data / translations).write_bytes((published / translations).read_bytes())
                city = {**AREA, "id": area}
                rules = build_municipal_overlay(Path(tmp), city, {}, {}, {}, {})["rules"]
                self.assertFalse(any(r.get("source_language_note") for r in rules))
                if area == "taichung":
                    instructions = rules[0]["instructions"]["en"]
                    self.assertIn("small amounts", instructions)
                    self.assertIn("obtain approval", instructions)
                    row["instructions"] += "公告已更新。"
                    source.write_text(json.dumps([row]))
                    changed, = build_municipal_overlay(Path(tmp), city, {}, {}, {}, {})["rules"]
                    self.assertTrue(changed["source_language_note"])
                    self.assertNotEqual(changed["instructions"]["en"], instructions)
                else:
                    by_town = {r.get("district"): r["instructions"]["en"] for r in rules}
                    self.assertIn("regardless of their material", by_town["埔心鄉"])
                    self.assertIn("ask the local cleaning team", by_town["二水鄉"])


if __name__ == "__main__":
    unittest.main()
