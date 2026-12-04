"""Exercise the data actually used by the resident directory and the weekly review report."""
import json
from pathlib import Path
import sys
import tempfile
import tomllib
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from bulky_updates import merge_channels, published_rows
from weekly_services import HOLIDAYS, RSS, city_snapshot, compare_directory, holiday_notices, run, taipei_notices


class BookingFeeds(unittest.TestCase):
    def test_city_downloads_reach_the_resident_channels(self):
        for area in ("taipei", "new-taipei"):
            snapshot = json.loads((ROOT / f"data/service-updates/{area}-bulky.json").read_text())
            service = tomllib.loads((ROOT / f"data/bulky/{area}.toml").read_text())
            channels = merge_channels(service, snapshot)
            self.assertTrue(all(c in channels for c in service["channel"] if not c.get("district") or c["kind"] != "phone"))
            if area == "taipei":
                self.assertTrue(all(c in channels for c in service["channel"]))
                row = snapshot["rows"][0]
                team = next(c for c in channels if c.get("district") == row["district"] and c["source_url"] == snapshot["source_url"]
                            and row["team"] in c["label"]["zh-Hant-TW"])
                self.assertIn(row["villages"], team["detail"]["en"])
                self.assertIn(row["hours"], team["detail"]["zh-Hant-TW"])
            else:
                row = snapshot["rows"][0]
                # A genuine published number change replaces the outdated district phone.
                row["phones"] = ["0223456789"]
                changed = merge_channels(service, snapshot)
                phones = [c for c in changed if c.get("district") == row["district"] and c["kind"] == "phone"]
                self.assertEqual([c["target"] for c in phones], ["tel:+886223456789"])
                self.assertIn("city lists pickup", phones[0]["detail"]["en"])
                self.assertEqual(phones[0]["source_url"], snapshot["source_url"])

    def test_city_report_preserves_last_import_and_rejects_missing_district(self):
        service = {"channel": [{"district": "南港區"}]}
        csv = "行政區,分隊,市話,各分隊收運轄區里,預約時間\n南港區,玉成分隊,(02)27881921,聯成里,早上06:00至下午04:30"
        fetch = lambda url: csv.encode("cp950")
        first, counts = city_snapshot("taipei", {}, "2026-12-01", fetch, service)
        self.assertEqual(counts["added"], 1)
        later, counts = city_snapshot("taipei", first, "2026-12-08", fetch, service)
        self.assertEqual((later["app_updated"], later["app_checked"], counts["status"]),
                         ("2026-12-01", "2026-12-08", "unchanged"))
        self.assertEqual(later["rows"][0]["hours"], "06:00–16:30")
        with self.assertRaisesRegex(ValueError, "District coverage changed"):
            published_rows("taipei", fetch(None), {"士林區", "南港區"})

    def test_directory_never_edits_booking_phones(self):
        url = "https://data.moenv.gov.tw/api/v2/wr_s_04?sort=ImportDate desc"
        metadata = {"success": True, "result": {"datasetId": 6360, "license": "1", "distribution": [
            {"resourceFormat": "JSON", "resourceDownloadUrl": url}]}}
        rows = [{"county": "新北市", "organizationname": "新北市板橋區清潔隊", "organizationtel": "02-2222-1234分機3"}]
        service = {"new-taipei": {"channel": [{"kind": "phone", "district": "板橋區", "target": "tel:+886222221234;ext=9"}]}}
        def download(u):
            return json.dumps(rows if u == url else metadata).encode()
        before = json.dumps(service)
        first, result = compare_directory({}, download, service, {"new-taipei": "新北市"})
        self.assertEqual(len(first["confirmed"]), 1)
        rows[0]["organizationtel"] = "02-2222-0000"
        _, result = compare_directory(first, download, service, {"new-taipei": "新北市"})
        self.assertEqual(result["status"], "review_required")
        self.assertEqual(result["lost_matches"], first["confirmed"])
        self.assertEqual(before, json.dumps(service))


class Notices(unittest.TestCase):
    def test_holiday_claims_and_withdrawals(self):
        def board(text):
            return (f'<title>2027 春節期間垃圾清運時間表</title><div class="Anchor_point" id="臺北市"><h3>臺北市</h3>'
                    f'<div class="info">{text}</div></div>').encode()
        names = {"taipei": "臺北市"}
        pending, result = holiday_notices({}, lambda _: board("尚未公布..."), names)
        self.assertFalse(pending["areas"]["臺北市"]["published"])
        self.assertEqual(result["changed_areas"], [])
        announced, result = holiday_notices(pending, lambda _: board("初一停收"), names)
        self.assertEqual(result["changed_areas"], ["臺北市"])
        image, result = holiday_notices(pending, lambda _: board('<img src="/timetable.png" alt="春節清運時間"/>'), names)
        self.assertTrue(image["areas"]["臺北市"]["published"])
        _, result = holiday_notices(announced, lambda _: board("尚未公布..."), names)
        self.assertEqual(result["status"], "review_required")
        with self.assertRaises(ValueError):
            holiday_notices(announced, lambda _: board(""), names)

    def test_rss_amendments_keep_the_official_link(self):
        xml = ('<rss><channel><item><title>垃圾收運調整</title><link>https://www.dep.gov.taipei/news</link>'
               '<description>{}</description><pubDate>Tue, 01 Dec 2026 02:12:29 GMT</pubDate></item></channel></rss>')
        first, _ = taipei_notices({}, lambda _: xml.format("A").encode())
        _, unchanged = taipei_notices(first, lambda _: xml.format("A").encode())
        _, revised = taipei_notices(first, lambda _: xml.format("B").encode())
        self.assertEqual(unchanged["notices_to_review"], [])
        self.assertEqual(revised["notices_to_review"][0]["url"], "https://www.dep.gov.taipei/news")

    def test_partial_failure_keeps_valid_files_and_produces_report(self):
        with tempfile.TemporaryDirectory() as temp:
            data = Path(temp) / "data"
            (data / "bulky").mkdir(parents=True)
            (data / "service-updates").mkdir()
            (data / "areas.toml").write_text('[[area]]\nid="taipei"\nname_zh="臺北市"')
            for area in ("taipei", "new-taipei"):
                (data / f"bulky/{area}.toml").write_text((ROOT / f"data/bulky/{area}.toml").read_text())
            saved = data / "service-updates/taipei-bulky.json"
            saved.write_text('{"checked":"previous"}')
            def fetch(url):
                if url == RSS:
                    return b"<rss><channel><item><title>Compost</title></item></channel></rss>"
                if url == HOLIDAYS:
                    return b"not the board"
                raise ValueError("Source unavailable")
            report = Path(temp) / "report.json"
            self.assertEqual(run(data, report, fetch, "2026-12-04"), 1)
            self.assertEqual(saved.read_text(), '{"checked":"previous"}')
            statuses = json.loads(report.read_text())["sources"]
            self.assertEqual(statuses["taipei-collection-news"]["status"], "checked")
            self.assertEqual(statuses["national-holiday-board"]["status"], "failed")


if __name__ == "__main__":
    unittest.main()
