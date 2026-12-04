"""National CSV transport and content provenance, using only in-memory publications."""
from datetime import datetime, timedelta
from hashlib import md5
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_csv as csv
from weekly_io import digest, TAIWAN


class NationalCSV(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(TAIWAN).replace(tzinfo=None)
        self.original = "https://odws.hccg.gov.tw/data/address.csv"
        self.checked = (self.now - timedelta(days=1)).isoformat(timespec="seconds")
        self.entry = {"resourceDownloadUrl": self.original, "resourceFormat": "CSV",
                      "resourceQualityCheckTime": self.checked}
        self.meta = {"datasetId": "157547", "license": "1", "distribution": [self.entry],
                     "modifiedDate": (self.now - timedelta(days=5)).isoformat(timespec="seconds")}
        self.direct = b'\xef\xbb\xbf"id","note"\r\n"1","a,b"\r\n"2","c"\r\n'
        self.converted = b'id,note\n1,"a,b"\n2,c\n'

    def test_publisher_outage_falls_back_to_bound_copy_without_mutating_an_equivalent_edition(self):
        prior = csv.csv_evidence(self.original, self.direct, None, {})
        get = Mock(side_effect=[TimeoutError(), self.converted])
        body, transport = csv.fetch_csv(self.meta, self.entry, {"odws.hccg.gov.tw"}, 512, get)
        self.assertEqual(body, self.converted)
        key = md5(self.original.encode(), usedforsecurity=False).hexdigest()
        url = f"https://quality.data.gov.tw/dq_download_csv.php?nid=157547&md5_url={key}"
        self.assertEqual(get.call_args.args, (url, {"quality.data.gov.tw"}, 512))
        self.assertEqual(transport, {"url": url, "quality_checked": self.checked, "sha256": digest(body)})
        self.assertNotEqual(transport["sha256"], prior["sha256"])
        self.assertEqual(csv.csv_evidence(self.original, body, transport, prior), prior)
        earlier = dict(prior, observed_at=(self.now - timedelta(days=2)).isoformat())
        changed = body.replace(b"c\n", b"d\n")
        evidence = csv.csv_evidence(self.original, changed, dict(transport, sha256=digest(changed)), earlier)
        self.assertEqual((evidence["url"], evidence["retrieved_from"], evidence["observed_at"]),
                         (self.original, url, self.checked))
        with self.assertRaisesRegex(ValueError, "predates"):
            csv.csv_evidence(self.original, changed, dict(transport, sha256=digest(changed)), prior)
        with self.assertRaisesRegex(ValueError, "checksum"):
            csv.csv_evidence(self.original, changed, transport, prior)

    def test_mirror_requires_a_recent_catalogue_check_of_this_distribution(self):
        get = Mock()
        for time in [self.now + timedelta(days=1), self.now - timedelta(days=6), self.now - timedelta(days=8)]:
            with self.subTest(time=time), self.assertRaisesRegex(ValueError, "stale or future"):
                self.entry["resourceQualityCheckTime"] = time.isoformat()
                csv.mirror_csv(self.meta, self.entry, 512, get)
        for entry in [dict(self.entry, resourceDownloadUrl="https://other.tw/data"), dict(self.entry, resourceFormat="SHP")]:
            with self.subTest(entry=entry), self.assertRaisesRegex(ValueError, "identify"):
                csv.mirror_csv(self.meta, entry, 512, get)
        get.assert_not_called()

    def test_healthy_direct_file_needs_no_mirror_and_bad_input_is_rejected(self):
        get = Mock(return_value=self.direct)
        body, transport = csv.fetch_csv(self.meta, self.entry, {"odws.hccg.gov.tw"}, 512, get)
        self.assertEqual(transport, {"url": self.original, "sha256": digest(body)})
        get.assert_called_once()
        with self.assertRaisesRegex(ValueError, "Unapproved"):
            csv.fetch_csv(self.meta, self.entry, {"unknown.tw"}, 512, get, prefer_mirror=True)
        get.assert_called_once()


if __name__ == "__main__":
    unittest.main()
