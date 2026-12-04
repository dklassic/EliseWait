"""Editorial safety at the boundary between the weekly feed and resident-facing rules."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from new_taipei_catalog import build_overlay, catalog_photo_links, review_digest


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False))


class EditorialOverlayTest(unittest.TestCase):
    def test_changed_text_requires_review_while_an_unrelated_item_still_routes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data = root / "data"
            editorial = data / "new-taipei-items"
            names = ["檯燈", "LED檯燈"]
            rows = [{"name": name, "classification": "不可燃垃圾", "recycling_status": "不可回收",
                     "disposal_guidance": "包妥後交循線回收車。", "photos": []} for name in names]
            write(editorial / "items.json", {names[0]: {"id": "ntpc-desk-lamp", "en": "Desk lamp"},
                                            names[1]: {"id": "ntpc-led-desk-lamp", "en": "LED desk lamp"}})
            write(editorial / "review-digests.json", {r["name"]: review_digest(r) for r in rows})
            write(editorial / "guidance.json", {"包妥後交循線回收車。": {"en": "Wrap and hand to the recycling crew.",
                  "stream": "general", "action_kind": "pickup", "pickup_stream": "recycling"}})
            write(editorial / "reminders.json", {})
            write(editorial / "reminder-actions.json", {})
            write(editorial / "classifications.json", {"不可燃垃圾": "Noncombustible waste"})
            write(data / "weekly/new-taipei-recycling-photos.json", {"photos": {}})
            write(data / "new-taipei-recycling-thumbnails.json", {"thumbnails": {}})
            rows[0]["disposal_guidance"] = "市府修改了交付方式。"
            write(data / "snapshots/new-taipei-recycling-items.json", {"records": [*rows, {**rows[0], "name": "新品"}]})
            catalog = build_overlay(root, [], {"id": "new-taipei", "tracker_url": "https://example.org/stops"})
            rules = {r["source_name"]: r for r in catalog["rules"]}
            self.assertEqual(set(catalog["coverage"]["pending"]), {"檯燈", "新品"})
            self.assertEqual(rules["檯燈"]["action_kind"], "consult")
            self.assertNotIn("pickup_stream", rules["檯燈"])
            self.assertEqual(rules["LED檯燈"]["pickup_stream"], "recycling")
            self.assertEqual(rules["LED檯燈"]["official_status"], "不可回收")

    def test_photo_must_match_its_reviewed_content(self):
        url = "https://recycle.ntpc.gov.tw/Upload/lamp.jpg"
        pin = {url: {"original_sha256": "approved", "path": "/media/new-taipei/lamp.jpg"}}
        def links(**check):
            return catalog_photo_links([url], {url: check}, pin)
        self.assertIn("thumbnail", links(status="ok", sha256="approved")[0])
        self.assertEqual(links(status="ok", sha256="replacement"), [{"url": url}])
        self.assertEqual(links(status="invalid", last_ok="before"), [])
        self.assertEqual(links(status="failed", last_ok="before", last_definitive_status="missing"), [])
        self.assertEqual(links(status="failed", last_ok="before", last_definitive_status="ok"), [{"url": url}])
