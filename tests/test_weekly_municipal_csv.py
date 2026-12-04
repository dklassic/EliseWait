import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_municipal_csv as municipal
from weekly_clothing import update


class MunicipalCsvTests(unittest.TestCase):
    def test_tainan_reads_only_the_approved_city_csv_and_preserves_embedded_newlines(self):
        uid = "e2ca280f-f72b-4a69-a8dc-af15e40bda32"
        primary = "https://soa.tainan.gov.tw/Api/Service/Get/" + uid
        url = "https://data.tainan.gov.tw/File/ResourceCsvDownload/" + uid
        meta = {"license": "1", "distribution": [
            {"resourceFormat": "JSON", "resourceDownloadUrl": primary},
            {"resourceFormat": "CSV", "resourceDownloadUrl": url}]}
        raw = '申請協會,申請位置,區域,里別,核定編號,核准設置期間\r\n社團,"1號\r\n對面",北區,里,證,期\r\n'.encode("utf-8-sig")
        with patch.object(municipal, "catalogue", return_value=meta), patch.object(municipal, "download", return_value=raw) as get:
            body, transport = municipal.static_csv("7003", primary)
            self.assertEqual(json.loads(body)["data"][0]["申請位置"], "1號\r\n對面")
            self.assertEqual(transport, {"url": url, "sha256": municipal.digest(raw)})
            get.assert_called_once()
            meta["distribution"][1]["resourceDownloadUrl"] = "https://quality.data.gov.tw/old.csv"
            with self.assertRaisesRegex(ValueError, "approved permit"):
                municipal.static_csv("7003", primary)

    def test_kaohsiung_mirror_needs_same_resource_and_licence(self):
        primary = "https://data.kcg.gov.tw/File/DirectDownload/example"
        meta = {"license": "1", "distribution": [{"resourceFormat": "CSV", "resourceDownloadUrl": primary}]}
        with patch.object(municipal, "catalogue", return_value=meta), patch.object(municipal, "mirror_csv", return_value=(b"x", {})) as get:
            self.assertEqual(municipal.static_csv("107033", primary), (b"x", {}))
            with self.assertRaisesRegex(ValueError, "differ"):
                municipal.static_csv("107033", primary + "2")
            meta["license"] = "2"
            with self.assertRaisesRegex(ValueError, "licence"):
                municipal.static_csv("107033", primary)
            get.assert_called_once()

    def test_clothing_mirror_preserves_the_last_newer_roster(self):
        key = "kaohsiung-clothing-open-roster"
        baseline = {"count": 2, "sha256": "old", "observed_at": "2026-12-03T11:00:00"}
        def run(value, checked):
            return update(state, {key: (86419, lambda: (
                {"count": 2, "sha256": value}, {"transport": {"quality_checked": checked}}))})
        state = {key: dict(baseline)}
        self.assertTrue(run("different", "2026-12-02T00:00:00")[1])
        self.assertEqual(state[key], baseline)
        self.assertEqual(run("old", "2026-12-02T00:00:00")[0][key]["status"], "unchanged")
        self.assertEqual(run("new", "2026-12-03T13:00:00")[0][key]["status"], "changed")
