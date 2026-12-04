import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_kinmen as kinmen


URL = "https://ws.kinmen.gov.tw/address.json"
QUALITY = "https://quality.data.gov.tw/dq_download_json.php?nid=171571"


def rows():
    result = []
    for town in kinmen.TOWNS:
        row = dict.fromkeys(kinmen.FIELDS, "")
        row.update(CountyCode="09020", TownCode=town, Village="村", HouseNumber="9號",
                   Road="路", XCoordinate="165000", YCoordinate="2680000")
        result.append(row)
    return result


def metadata():
    entry = {"resourceDownloadUrl": URL, "resourceFormat": "JSON", "resourceField": [{"name": k} for k in kinmen.FIELDS]}
    return {"datasetId": 171571, "identifier": "371020000A-QcVQ", "publisherOID": "2.16.886.101.90024.20002.20069",
            "license": "1", "modifiedDate": "2026-12-01 16:12:43", "distribution": [entry]}


class KinmenRegisterTests(unittest.TestCase):
    def test_rejects_unreviewed_publisher_future_or_withdrawn_licence(self):
        for update in ({"publisherOID": "other"}, {"datasetId": 111}, {"license": "2"},
                       {"modifiedDate": "2100-01-01"}, {"distribution": []}):
            with self.subTest(update=update), patch.object(kinmen, "download") as fetch:
                with self.assertRaises(ValueError):
                    kinmen.fetch_register({}, {**metadata(), **update})
                fetch.assert_not_called()
        with self.assertRaisesRegex(ValueError, "superseded"):
            kinmen.fetch_register({"catalogue_revision": "2026-12-02"}, metadata())

    def test_outage_uses_the_original_json_quality_copy(self):
        raw = json.dumps(rows()).encode()
        with patch.object(kinmen, "download", side_effect=TimeoutError), patch.object(
                kinmen, "quality_copy", return_value=(raw, {"url": QUALITY, "sha256": kinmen.digest(raw)})) as mirror:
            result, original, _, proof = kinmen.fetch_register({}, metadata())
        self.assertEqual(result, rows())
        self.assertEqual((original, proof["url"]), (URL, QUALITY))
        self.assertEqual(mirror.call_args.args[2], "JSON")
        self.assertEqual(mirror.call_args.args[1]["resourceDownloadUrl"], URL)

    def test_rejects_lost_town_low_coverage_or_wrong_coordinate_system(self):
        base = dict.fromkeys(kinmen.TOWNS, 1)
        self.assertEqual(kinmen.validate_rows(rows(), base), base)
        with self.assertRaisesRegex(ValueError, "all six"):
            kinmen.validate_rows(rows()[1:], base)
        with self.assertRaisesRegex(ValueError, "20%"):
            kinmen.validate_rows(rows(), {**base, "0902002": 2})
        bad = rows()
        bad[1]["XCoordinate"] = "118.31"
        with self.assertRaisesRegex(ValueError, "EPSG:3825"):
            kinmen.validate_rows(bad, base)

    def test_refresh_keeps_edition_on_mirror_and_rolls_back_both_files_on_bad_application(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(kinmen, "ROOT", Path(temp)):
            root = Path(temp)
            index = root / "data/stop-locations/kinmen.json"
            schedule = root / f"data/snapshots/{kinmen.SOURCE}.json"
            for folder in (index.parent, schedule.parent):
                folder.mkdir(parents=True)
            point = {"金城鎮/路9號": {"district": "金城鎮", "village": "村", "lat": 24.43, "lon": 118.32}}
            baseline = {"resource": URL, "sha256": "source-bytes", "catalog": kinmen.CATALOG, "coordinate_system": "EPSG:3825",
                        "rows_sha256": kinmen.row_digest(rows()), "town_counts": dict.fromkeys(kinmen.TOWNS, 1),
                        "points": point, "catalogue_revision": "2026-12-01T00:00:00", "observed_at": "2026-12-03T10:00:00"}
            index.write_text(json.dumps(baseline))
            original = {"retrieved_at": "old review", "resources": {"link": "original scan"},
                        "records": [{"id": "original-identity", "district": "金城鎮", "addr": "路9號", "time": "13:00",
                                     "source_url": "official page", "lat": 24.43, "lon": 118.32}]}
            schedule.write_text(json.dumps(original))
            old_files = index.read_bytes(), schedule.read_bytes()
            proof = {"url": QUALITY, "sha256": "quality-transcoding", "quality_checked": "2026-12-02T15:00:00"}
            def fetch():
                return list(reversed(rows())), URL, baseline["catalogue_revision"], proof
            def corrupt():
                schedule.write_text(json.dumps({**original, "retrieved_at": "invented new timetable review"}))
            with patch.object(kinmen, "catalogue", return_value={}), patch.object(kinmen, "fetch_register", side_effect=lambda *_: fetch()):
                with patch.object(kinmen, "build_points", return_value=point), patch.object(kinmen, "apply_locations") as apply:
                    self.assertEqual(kinmen.refresh(root)["status"], "unchanged")
                    apply.assert_not_called()
                with patch.object(kinmen, "build_points", return_value={}):
                    with self.assertRaisesRegex(ValueError, "ambiguous"):
                        kinmen.refresh(root)
                shifted = {"金城鎮/路9號": {**point["金城鎮/路9號"], "lon": 118.33}}
                with patch.object(kinmen, "build_points", return_value=shifted), patch.object(kinmen, "apply_locations", side_effect=corrupt):
                    with self.assertRaisesRegex(ValueError, "identity"):
                        kinmen.refresh(root)
                self.assertEqual((index.read_bytes(), schedule.read_bytes()), old_files)
