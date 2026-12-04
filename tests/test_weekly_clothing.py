import csv
import io
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_clothing as clothing


class ClothingChecks(unittest.TestCase):
    @staticmethod
    def page(first, size):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(["no", "county_code", "site_name", "address", "service_type", "item"])
        for number in range(first, first + size):
            writer.writerow([number, "A", "店", "甲路", "回收", "舊衣類"])
        return stream.getvalue().encode()

    def test_ministry_pages_require_unique_ids_and_last_page(self):
        url = "https://data.moenv.gov.tw/api/v2/wr_p_250?format=CSV"
        def fetch(page_url, hosts):
            offset = int(parse_qs(urlsplit(page_url).query)["offset"][0])
            return self.page(offset, 1000 if offset == 0 else 2)
        self.assertEqual(len(clothing.national_pages(url, fetch)), 1002)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            clothing.national_pages(url, lambda *_: self.page(1, 1000))

    def test_chiayi_flags_moves_without_changing_reviewed_destination_or_pin(self):
        rows = "編號,申請設置地點\n1,台中路1號\n2,新址\n".encode()
        snapshots = {"records": [{"addr": "臺中路１號"}, {"addr": "舊址"}]}
        edition = {"resourceDownloadUrl": "https://data.chiayi.gov.tw/file", "resourceDescription": "113年度",
                   "resourceAmount": 2}
        with patch.object(clothing, "download", return_value=rows), patch.object(clothing, "resource", return_value=edition), patch.object(clothing, "read_json", return_value=snapshots):
            state = {}
            report, failed = clothing.update(state, {"chiayi": (52385, clothing.chiayi)})
        self.assertFalse(failed)
        self.assertEqual(report["chiayi"]["status"], "review_required")
        self.assertEqual(report["chiayi"]["missing_reviewed_addresses"], ["舊址"])
        self.assertEqual(report["chiayi"]["roster_only_addresses"], ["新址"])
        self.assertEqual(state["chiayi"]["roster"], {"1": "台中路1號", "2": "新址"})

    def test_failed_source_keeps_its_baseline_and_other_results(self):
        state = {"bad": {"count": 25}}
        def fail():
            raise ValueError("invalid CSV")
        report, failed = clothing.update(state, {"bad": (1, fail), "ok": (2, lambda: ({"count": 1}, {}))})
        self.assertTrue(failed)
        self.assertEqual(state, {"bad": {"count": 25}, "ok": {"count": 1}})
        self.assertEqual(report["bad"]["status"], "failed")
        self.assertEqual(report["ok"]["status"], "changed")


class MunicipalReview(unittest.TestCase):
    def test_every_manual_inventory_has_an_actionable_review_entry(self):
        rows = clothing.manual_inventories()
        registry = clothing.tomllib.loads((clothing.ROOT / "data/sources.toml").read_text())
        expected = {s["id"] for s in registry["source"] if s["weekly"] == "manual"}
        self.assertEqual(set(rows), expected)
        for key, status in rows.items():
            snap = clothing.read_json(clothing.ROOT / "data/snapshots" / (key + ".json"))
            self.assertEqual(status["published"], len(snap["records"]))
        self.assertTrue(all(r["source_urls"] and r["published_scope"] for r in rows.values()))

    def test_offline_cross_check_retains_conflicts_and_marks_missing_districts(self):
        from tempfile import TemporaryDirectory
        from new_taipei_clothing import compare
        source = {"records": [{"id": "ntpc-1", "permit": "1", "district":"新店區", "addr":"安康路1號", "lat":24.9, "lon":121.5},
                              {"id":"ntpc-2","permit":"2","district":"板橋區","addr":"民生路2號","lat":None,"lon":None}]}
        html = '<table><tr><td class="table_info"><div>設置地址：新店區安康路1號<br>核准編號：1<br>核准年限：114-117年</div><a class="map" href="https://www.google.com/maps/search/24.9,121.5">地圖</a></td></tr></table>'
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder/"map.html").write_text(html)
            roster = folder/"新店區.txt"
            roster.write_text("1  1  新店區 安康里安康路1號    社團法人當地協會")
            result = compare(folder/"map.html", folder, source)
            self.assertEqual(result["corroborated"], 1)
            self.assertEqual(result["missing_published_districts"], ["板橋區"])
            self.assertEqual(set(result["review_published"]), {"2"})
            roster.write_text("1  1  新店區 安康里安康路2號    社團法人當地協會")
            result = compare(folder/"map.html", folder, source)
            self.assertEqual(result["corroborated"], 0)
            self.assertEqual(result["review_published"]["1"]["roster"], ["新店區安康路2號"])
