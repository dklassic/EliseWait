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
