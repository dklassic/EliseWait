import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import municipal_catalog_central as central


class CentralMunicipalCatalogTests(unittest.TestCase):
    def test_taichung_big5_nested_tables_reviewed_directions_and_photos(self):
        header = "<tr><th>物品名稱</th><th>圖片</th><th>是否可回收</th><th>說明</th></tr>"
        body = """<tr><td>001.筆 ( pen)</td>
        <td><a href="../../files/resource/9/筆 全.jpg"><img src="../../files/resource/9/筆 全.jpg"></a></td>
        <td>否</td><td>請交給清潔隊。<br>參考<a href="https://example.org/office">據點表</a>
        <!-- obsolete guidance --></td></tr>"""
        page = f'<tr><td><table>{header}{body}</table></td></tr><a href="?Page=1">1</a>'.encode("cp950")
        saved = {"請交給清潔隊。 參考據點表": {"instructions_en": "Consult the collection team."}}
        records, pages = central.parse_page("taichung", page, 1, saved, {})
        n, r = records[0]
        self.assertEqual((pages, n, r["name"], r["name_en"], r["instructions_en"]),
                         ({1}, 1, "筆", "pen", "Consult the collection team."))
        self.assertEqual(r["photos"], ["https://recycle.epb.taichung.gov.tw/files/resource/9/%E7%AD%86%20%E5%85%A8.jpg"])
        self.assertEqual(r["source_links"], [{"label": "據點表", "url": "https://example.org/office"}])
        changed = page.replace("請交給".encode("cp950"), "請洽".encode("cp950"))
        edited = central.parse_page("taichung", changed, 1, saved, {})[0][0][1]
        self.assertNotIn("instructions_en", edited)
        self.assertNotIn("handoff", edited)

    def test_pagination_fails_on_a_repeated_publisher_page(self):
        page = """<table><tr><th>是否可回收</th></tr><tr><td>001.筆(pen)</td><td></td>
        <td>否</td><td>請先拆開。</td></tr></table><a href="?Page=2">下一頁</a>""".encode("cp950")
        with self.assertRaisesRegex(ValueError, "out-of-sequence"):
            central.fetch_directory("taichung", lambda url, hosts, limit: page)
        with self.assertRaisesRegex(ValueError, "Missing changhua"):
            central.parse_page("changhua", b"<html></html>", 1, {}, {})

    def test_conditional_or_negative_township_directive_has_no_pickup(self):
        changes = central.district_rules("芬園鄉不可交付清潔隊垃圾車，其餘鄉鎮市請交付清潔隊資源回收車。")
        self.assertNotIn("handoff", changes[0])
        self.assertEqual(changes[1]["handoff"], "recycling")
        self.assertEqual(set(changes[1]["districts"]), set(central.TOWNS) - {"芬園鄉"})
        split = central.district_rules("田尾鄉、北斗鎮等3鄉鎮市請交付資源回收車，其餘鄉鎮市請交給垃圾車。")
        self.assertEqual(split, [])

    def test_catalogs_cover_publisher_numbering_and_distinguish_category_from_handoff(self):
        def snapshot(city):
            rows = json.loads((central.DATA / f"{city}.json").read_text())["records"]
            indexes = [r["source_index"] for r in rows]
            self.assertEqual(indexes, list(range(1, len(rows) + 1)))
            self.assertEqual(len(set(r["key"] for r in rows)), len(rows))
            return {r["name"]: r for r in rows}

        tc = snapshot("taichung")
        self.assertEqual(tc["筆"]["name_en"].lower(), "pen")
        self.assertEqual(tc["筆"]["category"], "否")
        self.assertIn("筆殼", tc["筆"]["instructions"])
        self.assertIn("原子筆", tc["筆"]["aliases"])
        self.assertEqual(tc["原子筆塑膠外殼"]["item_id"], "ballpoint-pen-barrel")
        self.assertEqual(tc["潤滑油"]["item_id"], "ntpc-used-lubricating-or-motor-oil")
        self.assertNotIn("handoff", tc["筆"])
        self.assertNotIn("handoff", tc["旅行箱"])
        self.assertNotIn("handoff", tc["蓮蓬頭"])
        self.assertNotIn("handoff", tc["瓦斯鋼瓶(瓦斯桶)"])
        self.assertEqual(tc["熟廚餘"]["handoff"], "food")
        ch = snapshot("changhua")
        suitcase = ch["行李箱"]
        self.assertEqual(suitcase["name_en"], "Suitcase")
        def by_town(row):
            found = {town: b for b in row["district_rules"] for town in b["districts"]}
            self.assertEqual(sum(len(b["districts"]) for b in row["district_rules"]), len(found))
            return found
        routes = by_town(suitcase)
        self.assertNotIn("handoff", suitcase)
        self.assertEqual(set(routes), set(central.TOWNS))
        self.assertEqual(sum(b["handoff"] == "recycling" for b in routes.values()), 8)
        self.assertEqual(routes["埤頭鄉"]["handoff"], "recycling")
        self.assertEqual(routes["彰化市"]["handoff"], "general")
        self.assertEqual(ch["廢食用油（回鍋油、過期食用油）"]["item_id"], "cooking-oil")
        self.assertIn("plastic-showerhead", ch["蓮蓬頭"]["also_ids"])
        parts = by_town(ch["蓮蓬頭"])
        self.assertNotIn("handoff", parts["埤頭鄉"])
        self.assertIn("管線", parts["埤頭鄉"]["instructions"])
        self.assertEqual(parts["芬園鄉"]["handoff"], "general")
        self.assertEqual(parts["彰化市"]["handoff"], "recycling")
        self.assertIn("報紙", by_town(ch["鏡子"])["二林鎮"]["instructions"])
        self.assertNotIn("district_rules", ch["碳粉匣"])
        self.assertNotIn("handoff", by_town(ch["鎢絲燈泡"])["彰化市"])
        self.assertEqual(by_town(ch["廢食用油（回鍋油、過期食用油）"])["永靖鄉"]["handoff"], "food")
        self.assertNotIn("handoff", by_town(ch["雨傘"])["大城鄉"])


if __name__ == "__main__":
    unittest.main()
