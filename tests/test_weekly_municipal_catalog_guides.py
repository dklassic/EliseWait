import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import municipal_catalog_guides as guides
from municipal_item_catalog import validate_rows


class SupplementTests(unittest.TestCase):
    def snapshot(self, area):
        return json.loads((guides.DATA / "municipal-items" / (area + ".json")).read_text())

    def test_all_reviewed_groups_remain_scoped_without_inventing_services(self):
        settings = json.loads((guides.SOURCES / "guides.json").read_text())
        for area in settings:
            snapshot = self.snapshot(area)
            if area not in {"yilan", "kaohsiung", "pingtung", "kinmen"}:
                self.assertEqual(guides.catalog(area), snapshot)
            rows = snapshot["records"]
            validate_rows(rows)
            self.assertTrue(all(not r["photos"] for r in rows), area)
            for row in rows:
                if row["key"].startswith("reviewed-"):
                    self.assertNotIn("handoff", row)
                    self.assertEqual("other", row["classification"])
        tainan = next(r for r in self.snapshot("tainan")["records"] if r["key"] == "reviewed-plastic-bag")
        self.assertIn("乾淨單一材質", tainan["name"])
        miaoli = next(r for r in self.snapshot("miaoli")["records"] if "保險箱" == r["name"])
        self.assertEqual("頭份市", miaoli["district"])

    def test_conditions_do_not_become_searchable_objects(self):
        rows = {r["key"] for r in guides.reviewed_rows("miaoli")}
        self.assertNotIn("reviewed-toufen-small-cat-litter", rows)
        self.assertNotIn("reviewed-toufen-other-cat-litter", rows)
        self.assertIn("reviewed-toufen-suitcase", rows)

    def test_yilan_serials_mixed_food_and_small_appliance_exclusions(self):
        rows = {r["key"]: r for r in self.snapshot("yilan")["records"]}
        self.assertTrue(set(f"feed-{i}" for i in range(1, 42)).issubset(rows))
        self.assertIn("遙控器", rows["feed-25"]["aliases"])
        self.assertNotIn("handoff", rows["feed-25"])
        self.assertEqual("recycling", rows["feed-26"]["handoff"])
        self.assertEqual("other", rows["feed-29"]["classification"])
        self.assertTrue(rows["feed-29"]["source_links"])
        with self.assertRaises(ValueError):
            guides.parse_yilan(b"[]")

    def test_superseded_pressure_vessel_advice_is_only_in_source_evidence(self):
        row = next(r for r in self.snapshot("yilan")["records"] if r["key"] == "feed-4")
        self.assertIn("應先行打洞", row["publisher_handling"])
        self.assertNotIn("應先行打洞", row["instructions"])
        self.assertIn("勿自行打洞", row["instructions"])
        self.assertIn("販賣業者", row["instructions"])

    def test_primary_tables_keep_negative_cells_and_quantity_exceptions(self):
        pt = self.snapshot("pingtung")["records"]
        self.assertEqual(19, sum(r["key"].startswith("table-") for r in pt))
        return_cylinder = next(r for r in pt if r["name"] == "廢鐵類（不可回收）")
        self.assertIn("瓦斯行", return_cylinder["instructions"])
        self.assertNotIn("handoff", return_cylinder)
        ks = self.snapshot("kaohsiung")["records"]
        self.assertEqual(18, sum(r["key"].startswith("example-") for r in ks))
        rubble = next(r for r in ks if "石材碎片" in r["name"])
        self.assertIn("申請代運", rubble["instructions"])
        self.assertNotIn("handoff", rubble)
        km = [r for r in self.snapshot("kinmen")["records"] if r["key"].startswith("guide-")]
        self.assertEqual(33, len(km))
        self.assertTrue(any(r.get("illustrated") for r in km))

    def test_hsinchu_city_chart_books_bikes_and_distinguishes_raincoats(self):
        import tomllib
        original = guides.DATA / "sorting-guides/hsinchu-city.toml"
        choices = {c["id"]: c for c in tomllib.loads(original.read_text())["choice"]}
        self.assertEqual("booking", choices["bike"]["action_kind"])
        self.assertEqual("recycling", choices["raincoat-light"]["stream"])
        self.assertEqual("general", choices["raincoat-other"]["stream"])
        self.assertIn("15 公斤", choices["small-electrics"]["guidance"][guides.ZH])
        self.assertEqual("recycling", choices["ballpoint-barrel"]["stream"])
        self.assertEqual("general", choices["ballpoint-refill"]["stream"])

    def test_article_hash_ignores_chrome_but_changes_for_attachment_replacement(self):
        url = "https://example.org/guide"
        entry = {"kind": "html", "url": url, "xpath": "//article",
                 "attachments_xpath": "//article//a/@href"}
        source = {url: b'<html><header>count 1</header><article>Paper<a href="/guide.pdf">PDF</a></article></html>',
                  "https://example.org/guide.pdf": b"%PDF-original"}
        def read(u, hosts):
            return source[u]
        baseline = guides.watch_source(entry, reader=read)
        source[url] = source[url].replace(b"count 1", b"count 2")
        self.assertEqual(baseline, guides.watch_source(entry, reader=read))
        source["https://example.org/guide.pdf"] = b"%PDF-replaced"
        self.assertNotEqual(baseline, guides.watch_source(entry, reader=read))
        source["https://example.org/guide.pdf"] = b"<html>not a PDF</html>"
        with self.assertRaises(ValueError):
            guides.watch_source(entry, reader=read)
