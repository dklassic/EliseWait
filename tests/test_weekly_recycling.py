from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from urllib.error import HTTPError

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_recycling as weekly
from weekly_recycling_photos import CITY, DEPLOYMENT, PHOTO_PATH, approve, examine, inspect_image, sweep

URL = CITY + "/Upload/lamp.jpg"
NOW = "2026-12-04T08:00:00Z"
LATER = "2026-12-11T08:00:00Z"


def image(color, fmt="JPEG"):
    out = BytesIO()
    Image.new("RGB", (14, 12), color).save(out, fmt)
    return out.getvalue()


def error(code):
    raise HTTPError(URL, code, "test", {}, BytesIO())


def source(name="檯燈", *, mobile_guidance=None, photo="/Upload/lamp.jpg"):
    guidance = '交清潔隊<br>詳見<a href="/Home/Help">說明</a>'
    mobile_guidance = guidance if mobile_guidance is None else mobile_guidance
    return f'''<div class="content_box search"><table class="search_item a11y_focus">
    <tr><th class="item_img"><img src="{photo}"></th><th>物品名稱</th><th>排出分類</th>
    <th>排出方式建議</th><th class="recycle yes">可回收</th></tr>
    <tr><td>{name}</td><td>廢電子電器</td><td>{guidance}</td></tr>
    <tr><td>提醒事項</td><td>家戶</td></tr></table><table class="search_item mobile">
    <tr><td class="item_img"><img src="{photo}"></td></tr><tr><td class="item_tittle">{name}</td></tr>
    <tr><th>排出分類</th></tr><tr><td>廢電子電器</td></tr><tr><th>排出方式建議</th></tr>
    <tr><td>{mobile_guidance}</td></tr><tr><th>提醒事項</th></tr><tr><td>家戶</td></tr>
    <tr><th class="recycle yes">可回收</th></tr></table></div>'''.encode()


class RecyclingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = Path(self.temp.name)
        (self.data / "sources.toml").write_bytes((weekly.ROOT / "data/sources.toml").read_bytes())
        self.snapshot = self.data / "snapshots/new-taipei-recycling-items.json"
        self.health = self.data / "weekly/new-taipei-recycling-photos.json"
        self.payload = source()
        self.body = image("blue")
        self.calls = []

    def fetch(self, url, origin, pattern, **kwargs):
        self.calls.append(url)
        if url == weekly.LOOKUP:
            self.assertEqual(kwargs["data"], b"id=")
            return "text/html", self.payload
        return "image/jpeg", self.body

    def test_complete_tables_dates_and_replay(self):
        first = weekly.run(self.data, now=NOW, fetch=self.fetch)
        before = self.snapshot.read_bytes()
        record = json.loads(before)["records"][0]
        self.assertEqual("交清潔隊\n詳見說明", record["disposal_guidance"])
        self.assertEqual([{"url": CITY + "/Home/Help", "label": "說明"}], record["links"])
        self.assertEqual([URL], record["photos"])
        self.assertEqual(["檯燈"], first["new-taipei-recycling-editorial"]["pending"])
        second = weekly.run(self.data, now=LATER, fetch=self.fetch)
        self.assertEqual(second[weekly.SOURCE]["status"], "unchanged")
        self.assertEqual(before, self.snapshot.read_bytes())
        self.assertEqual(self.calls, [weekly.LOOKUP, URL, weekly.LOOKUP, URL])

    def test_reject_partial_mobile_drift_or_unexpected_redirect_path(self):
        for payload in (source()[:-8], source(mobile_guidance="別的方式"), source(photo="https://other.example/a.jpg")):
            with self.assertRaises(ValueError):
                weekly.parse(payload, {})
        with self.assertRaises(ValueError):
            approve(CITY + "/images/logo.jpg", CITY, PHOTO_PATH)

    def test_failed_source_preserves_working_catalog_and_checks_previous_photos(self):
        weekly.run(self.data, now=NOW, fetch=self.fetch)
        before = self.snapshot.read_bytes()
        self.payload = b"<html>temporarily unavailable</html>"
        report = weekly.run(self.data, now=LATER, fetch=self.fetch)
        self.assertEqual(report[weekly.SOURCE]["status"], "failed")
        self.assertEqual(self.snapshot.read_bytes(), before)
        self.assertEqual(json.loads(self.health.read_bytes())["photos"][URL]["last_ok"], LATER)
        self.assertEqual(json.loads(self.health.read_bytes())["catalog_last_ok"], NOW)
        self.snapshot.unlink()
        self.calls.clear()
        without_snapshot = weekly.run(self.data, now=LATER, fetch=self.fetch)
        self.assertEqual(without_snapshot[weekly.SOURCE]["status"], "failed")
        self.assertIn(URL, self.calls)
        self.assertFalse(self.snapshot.exists())

    def test_removed_and_current_originals_checked_and_changes_describe_owners(self):
        weekly.run(self.data, now=NOW, fetch=self.fetch)
        self.payload = source(photo="/Upload/updated.jpg")
        self.body = image("green")
        result = weekly.run(self.data, now=LATER, fetch=self.fetch)["new-taipei-recycling-photos"]
        self.assertEqual(2, result["count"])
        self.assertIn("sha256", result["field_changes"]["changed"][URL])
        self.assertEqual(["檯燈"], result["observations"][URL]["items"])

    def test_response_bytes_determine_image_format(self):
        self.assertEqual(inspect_image("image/jpeg", image("red", "WEBP"))["content_type"], "image/webp")
        for mime, payload in [("text/html", b"error"), ("image/jpeg", b"<html>Error</html>"),
                              ("image/jpeg", image("red")[:120])]:
            with self.assertRaises(ValueError):
                inspect_image(mime, payload)

    def test_known_substitute_image_returns_invalid_with_last_good_digest(self):
        good = examine(URL, {}, NOW, self.fetch)
        substitute = image("pink")
        entry = examine(URL, good, LATER, lambda *a: ("image/jpeg", substitute),
                        placeholder_hashes={sha256(substitute).hexdigest()})
        self.assertEqual(entry["status"], "invalid")
        self.assertEqual(entry["last_ok"], NOW)
        self.assertEqual(entry["sha256"], good["sha256"])

    def test_photo_retains_last_verified_hash_and_distinguishes_transport(self):
        good = examine(URL, {}, NOW, self.fetch)
        old_hash = good["sha256"]
        missing = examine(URL, good, LATER, lambda *a: error(404))
        transient = examine(URL, missing, LATER, lambda *a: error(503))
        self.assertEqual("failed", transient["status"])
        self.assertEqual("missing", transient["last_definitive_status"])
        self.assertEqual(transient["last_ok"], NOW)
        self.assertEqual(transient["sha256"], old_hash)
        deferred = sweep([URL], {URL: good}, LATER, lambda *a: self.fail("network access"), time_budget=0)
        self.assertEqual(deferred[URL]["outcome"], "deferred")
        self.assertEqual(deferred[URL]["checked_at"], NOW)

    def test_detect_abrupt_photo_loss_before_replacing_healthy_snapshot(self):
        prior = weekly.parse(source(), {})
        stripped = source().replace(b'<img src="/Upload/lamp.jpg">', b"")
        with self.assertRaisesRegex(ValueError, "advertised photos"):
            weekly.parse(stripped, {"檯燈": prior[0]})

    def test_retry_limited_partial_sweep_carries_unattempted_urls_forward(self):
        urls = [CITY + f"/Upload/{i}.jpg" for i in range(16)]
        partial = sweep(urls, {}, NOW, lambda *args: error(429))
        deferred = {u for u,p in partial.items() if p["outcome"] == "deferred"}
        self.assertTrue(deferred)
        self.assertTrue(all("checked_at" not in partial[u] for u in deferred))
        complete = sweep(urls, partial, LATER, self.fetch)
        self.assertTrue(all(p["outcome"] == "attempted" and p["status"] == "ok" for p in complete.values()))
        self.assertIn(self.calls[0], deferred)

    def test_thumbnails_pending_before_deploy_and_changed_until_reviewed(self):
        body = self.body
        sha = sha256(body).hexdigest()
        manifest = {"thumbnails": {URL: {"path": "/media/new-taipei/x.jpg", "sha256": sha, "original_sha256": sha}}}
        (self.data / "new-taipei-recycling-thumbnails.json").write_text(json.dumps(manifest))
        originals = {URL: {"sha256": sha}}
        pending = weekly.thumbnail_checks(self.data, originals, {}, NOW, lambda *a: error(404))
        self.assertEqual("pending_deployment", pending[URL]["status"])
        missed = weekly.thumbnail_checks(self.data, originals, pending, LATER, lambda *a: error(404))
        self.assertEqual("missing", missed[URL]["status"])
        checked = weekly.thumbnail_checks(self.data, originals, pending, LATER, self.fetch)
        self.assertTrue(checked[URL]["verified_deployment"])
        self.assertIn(DEPLOYMENT + "/media/new-taipei/x.jpg", self.calls)
        replaced = weekly.thumbnail_checks(self.data, {URL: {"sha256": "a"*64}}, checked, LATER,
                                           lambda *a: ("image/jpeg", image("black")))
        self.assertFalse(replaced[URL]["source_matches"])
        self.assertEqual("invalid", replaced[URL]["status"])
        self.assertEqual(sha, replaced[URL]["sha256"])
        self.assertNotEqual(sha, replaced[URL]["observed_sha256"])

    def test_changed_guidance_and_missing_bindings_require_review(self):
        rows = weekly.parse(source(), {})
        folder = self.data / "new-taipei-items"
        folder.mkdir()
        (folder / "items.json").write_text(json.dumps({"檯燈": {"id": "lamp"}, "gone": {"id": "old"}}))
        (folder / "review-digests.json").write_text(json.dumps({"檯燈": weekly.review_digest(rows[0])}))
        current = {"檯燈": dict(rows[0], disposal_guidance="新方式")}
        review = weekly.editorial_review(self.data, current)
        self.assertEqual(review["published"], 0)
        self.assertEqual(review["changed_guidance"], ["檯燈"])
        self.assertEqual(review["missing_labels"], ["gone"])

    def test_disabled_source_makes_no_requests(self):
        path = self.data / "sources.toml"
        path.write_text(path.read_text().replace('[access.new_taipei_recycling_lookup]\nautomated = "permitted"',
                                                '[access.new_taipei_recycling_lookup]\nautomated = "withdrawn"'))
        self.assertEqual(weekly.run(self.data, fetch=self.fetch)[weekly.SOURCE]["status"], "skipped")
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
