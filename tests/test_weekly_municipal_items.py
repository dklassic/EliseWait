import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from weekly_municipal_items import reconcile
from municipal_item_catalog import photo_key
from municipal_catalog_photos import check_area


def row(n):
    return {"key": str(n), "name": f"物品{n}", "category": "一般垃圾", "classification": "general",
            "instructions": "包妥後交資源回收車。", "url": "https://example.org/guide", "photos": [],
            "handoff": "recycling"}


class WeeklyCatalog(unittest.TestCase):
    def test_partial_and_duplicate_fetches_preserve_checked_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "city.json"
            original = [row(i) for i in range(10)]
            path.write_text(json.dumps(original))
            for incomplete in (original[:2], original + original[:1]):
                with self.assertRaises(ValueError):
                    reconcile(path, incomplete, {}, "2026-12-05")
                self.assertEqual(json.loads(path.read_text()), original)

    def test_reconcile_keeps_wrapper_and_dates_only_changed_advice(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "city.json"
            original = [row(i) for i in range(2)]
            path.write_text(json.dumps({"area": "test", "records": original}))
            fresh = [{**original[0], "photos": ["https://example.org/a.jpg"]},
                     {**original[1], "handoff": "general"}, row(2)]
            dates, result = reconcile(path, fresh, {}, "2026-12-05")
            self.assertEqual(dates, {"1": "2026-12-05", "2": "2026-12-05"})
            self.assertEqual((result["added"], result["changed"]), (1, 2))
            self.assertEqual(json.loads(path.read_text()), {"area": "test", "records": fresh})
            self.assertEqual(reconcile(path, fresh, dates, "2026-12-06")[1]["status"], "unchanged")

    def test_interrupted_image_sweep_keeps_checked_results_and_marks_new_urls(self):
        old, new = "https://example.org/old.jpg", "https://example.org/new.jpg"
        health, result = check_area("taipei", [{"photos": [old, new]}], {old: {"status": "ok"}}, time_budget=0)
        self.assertEqual(health[old], {"status": "ok", "deferred": True})
        self.assertEqual(health[new], {"status": "unverified", "deferred": True})
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["detail"], "2 deferred until the next pass")

    def test_municipal_photo_urls_match_publisher_filename_encodings(self):
        self.assertEqual(photo_key("https://example.org/p/燈 1.jpg"), photo_key("https://example.org/p/%E7%87%88%201.jpg"))
