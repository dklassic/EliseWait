import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from municipal_item_catalog import build_municipal_overlay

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


if __name__ == "__main__":
    unittest.main()
