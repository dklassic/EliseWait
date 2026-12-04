import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import municipal_catalog_north as north


def taipei_page(number, total, heading, classification, method, details):
    return f'''<div class=racy_sear><div class=h2><span>可回收(Recyclable)</span></div>
    <table><tr><th colspan=3 scope=row>{heading}<tr><td class=w_colo>分類<td>{classification}
    <td rowspan=4><img src="../../upload/recycle/example.jpg"><tr><td class=w_colo>方式<td>{method}
    <tr><td class=w_colo>管道<td>社區回收站<tr><td class=w_colo>說明<td>{details}</table></div>
    <a href="/page/recycle/index.aspx?page=2">最尾頁</a><option selected value={number}>{number}
    <label>資料總數：{total}</label>'''


def taoyuan_page(page, count):
    return f'''<div class="result_box" id="item_123">
        <span class="item_type">廢照明光源</span><span class="item_name">小燈泡</span>
        <input id="hdn_path" value="image/圖片/燈泡.jpg">
        <span class="car" style="background:#FF8565;">不可交付循線回收車</span>
        <input id="hdn_car" value="否">
        <span class="item_content">請妥善防破包裝後，交給循線垃圾車。</span></td>
        <span id="ContentPlaceHolder1_lblPageIndex">{page}/2</span>
        <span id="ContentPlaceHolder1_lblDataCount">{count}</span>'''


class NorthernMunicipalCatalogTests(unittest.TestCase):
    def test_taipei_pagination_and_row_stability(self):
        cat = "立體類(Solid Waste)-每周 2.4.6 交由清潔隊回收車"
        lamp = taipei_page(1, 2, cat, "廢家電類appliance waste-檯燈(LED desk lamps)", "無", "拆解 → 破碎")
        second = taipei_page(2, 2, cat, "瓶罐類-水瓶(Water bottles)", "交付清潔隊回收", "")
        with patch.object(north, "download", side_effect=[lamp.encode(), second.encode()]):
            rows = north.fetch_taipei()
        self.assertEqual(["desk-lamp", rows[1]["key"]], [r["key"] for r in rows])
        self.assertEqual([2, 4, 6], rows[0]["days"])
        self.assertIn("LED檯燈", rows[0]["aliases"])
        self.assertEqual("recycling", rows[0]["handoff"])
        self.assertEqual("社區回收站", rows[0]["channels"])
        _, _, [raw] = north.parse_taipei_page(lamp, 1)
        raw.update(page=14, index=5, photos=["/upload/recycle/replaced.jpg"])
        moved = north.taipei_record(raw)
        self.assertEqual(rows[0]["key"], moved["key"])
        self.assertIn("?page=14#", moved["url"])
        self.assertTrue(moved["photos"][0].endswith("/replaced.jpg"))
        with self.assertRaisesRegex(ValueError, "returned page"):
            north.parse_taipei_page(second, 1)
        with patch.object(north, "download", side_effect=[lamp.encode(), second.replace("總數：2", "總數：3").encode()]):
            with self.assertRaisesRegex(ValueError, "changed"):
                north.fetch_taipei()

    def test_taoyuan_controls_and_negative_truck_badge(self):
        text = """<input type="hidden" name="__VIEWSTATE" value="state&amp;test">
        <a id="ContentPlaceHolder1_link17" class="link_box"
           href="javascript:__doPostBack(&#39;ctl00$ContentPlaceHolder1$link17&#39;,&#39;&#39;)">廢照明光源</a>"""
        form = north.TaoyuanForm(text)
        event, anchor = form.categories[0]
        self.assertEqual("state&test", form.state["__VIEWSTATE"])
        self.assertEqual("ctl00$ContentPlaceHolder1$link17", event)
        page, last, count, [raw] = north.parse_taoyuan_page(taoyuan_page(2, 11))
        self.assertEqual((2, 2, 11), (page, last, count))
        record = north.taoyuan_record(raw, anchor)
        self.assertEqual("不可交付循線回收車", record["source_handoff"])
        self.assertEqual("general", record["handoff"])
        self.assertEqual("123", record["key"])
        self.assertTrue(record["url"].endswith("#ContentPlaceHolder1_link17"))
        self.assertNotIn("圖片", record["photos"][0])

    def test_published_rows_preserve_handoffs_and_preparation(self):
        taipei = json.loads((north.DATA / "taipei.json").read_text())
        ty = json.loads((north.DATA / "taoyuan.json").read_text())
        for rows in (taipei, ty):
            self.assertEqual(len(rows), len({r["key"] for r in rows}))
            self.assertTrue(all(r["name"] and r["instructions"] for r in rows))
        by_key = {r["key"]: r for r in taipei}
        bottle = by_key["3921161a802aa8602365"]
        self.assertEqual(("礦泉水瓶", "Mineral water bottles"), (bottle["name"], bottle["name_en"]))
        self.assertIn("lithium", by_key["usb-handheld-fan"]["instructions_en"])
        self.assertNotIn("handoff", by_key["dry-cell-handheld-fan"])
        self.assertIn("garbage bag", by_key["dry-cell-handheld-fan"]["instructions_en"])
        ceramic = next(r for r in taipei if r["name"] == "陶瓷容器")
        self.assertTrue(ceramic["recycling_status"].startswith("不可"))
        self.assertEqual("recycling", ceramic["handoff"])
        shells = next(r for r in taipei if r["name"] == "椰子殼、榴槤殼")
        self.assertEqual(("food", "recycling"), (shells["classification"], shells["handoff"]))
        pizza = next(r for r in taipei if r["name"] == "披薩盒")
        self.assertNotIn("handoff", pizza)
        self.assertIn("grease", pizza["instructions_en"])
        by_name = {r["name"]: r for r in ty}
        self.assertEqual("food", by_name["葉菜、果皮類、剩菜"]["handoff"])
        self.assertEqual("recycling", by_name["led燈具"]["handoff"])
        self.assertNotIn("handoff", by_name["電冰箱"])
        self.assertNotIn("handoff", by_name["隔熱玻璃"])
        self.assertNotIn("handoff", by_name["鋰電池(露營用、大型鋰電池)"])


if __name__ == "__main__":
    unittest.main()
