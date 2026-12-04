"""Offline release acceptance for language, geometry, catalogue metadata and review deadlines."""
from contextlib import ExitStack, redirect_stdout
from datetime import date, datetime, timedelta
from io import BytesIO, StringIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import source_records as provenance
import weekly_catalog as catalog
import weekly_reference as reference
from weekly_io import digest


def archive(name, data):
    output = BytesIO()
    with ZipFile(output, "w") as handle:
        handle.writestr(name, data)
    return output.getvalue()


class ReferenceRelease(unittest.TestCase):
    def setUp(self):
        self.context = ExitStack()
        self.addCleanup(self.context.close)
        self.root = Path(self.context.enter_context(tempfile.TemporaryDirectory()))
        self.data = self.root / "data"
        self.static = self.root / "static"
        for directory in (self.static, self.data / "location", self.data / "search", self.data / "weekly"):
            directory.mkdir(parents=True)
        self.context.enter_context(patch.object(reference, "DATA", self.data))
        self.context.enter_context(patch.object(reference, "STATIC", self.static))
        self.registry = """[access.cns_download]
automated = "permitted"
hosts = ["data.cns11643.gov.tw"]
[reuse.cns_ogdl]
license = "Open Government Data License"
[[source]]
id = "cns-character-readings"
weekly = "reference"
access = "cns_download"
reuse = "cns_ogdl"
resources = { unicode = "https://data.cns11643.gov.tw/opendata/MapingTables.zip", zhuyin = "https://data.cns11643.gov.tw/opendata/Properties.zip" }
"""
        self.boundary_spec = """catalog = "https://data.gov.tw/dataset/7441"
license_url = "https://data.gov.tw/license"
resource = "https://www.tgos.tw/older.zip"
layer = "TOWN_MOI_1140101"
supplementary_layer = "Town_Majia_Sanhe"
sha256 = "old"
publisher_updated = 2025-12-24
app_updated = 2025-12-25
app_checked = 2025-12-25
"""
        (self.data / "sources.toml").write_text(self.registry)
        (self.data / "areas.toml").write_text('[[area]]\nname_zh="臺北市"\nid="taipei"\n')

    def scratch(self):
        return Path(self.context.enter_context(tempfile.TemporaryDirectory(dir=self.root)))

    def test_suspended_access_or_changed_license_does_not_fetch_an_archive(self):
        path = self.data / "sources.toml"
        path.write_text(self.registry.replace('[access.cns_download]\nautomated = "permitted"',
                                              '[access.cns_download]\nautomated = "suspended"'))
        with patch.object(reference, "catalogue") as metadata, patch.object(reference, "download") as get:
            self.assertEqual(reference.cns(self.scratch())["status"], "skipped")
            metadata.assert_not_called()
            get.assert_not_called()
            path.write_text(self.registry)
            metadata.return_value = {"datasetId": 5961, "license": "changed", "distribution": []}
            with self.assertRaisesRegex(ValueError, "licen"):
                reference.cns(self.scratch())
            get.assert_not_called()

    def test_cns_provenance_and_coverage_rejection(self):
        urls = ("https://data.cns11643.gov.tw/opendata/MapingTables.zip",
                "https://data.cns11643.gov.tw/opendata/Properties.zip")
        resources = {urls[0]: archive("Unicode/CNS2UNICODE_sample.txt", "mapping"),
                     urls[1]: archive("CNS_phonetic.txt", "reading")}
        metadata = {"license": "1", "datasetId": 5961, "distribution": [
            {"resourceFormat": "ZIP", "resourceDownloadUrl": url} for url in urls]}
        output = self.data / "search/cns-readings.bin"
        output.write_bytes(b"old-pair" * 10)
        provenance = self.data / "weekly/cns-character-readings.json"
        with patch.object(reference, "catalogue", return_value=metadata), \
                patch.object(reference, "download", side_effect=lambda url, hosts, limit: resources[url]), \
                patch.object(reference, "run") as convert:
            accepted = b"new-pair" * 9
            convert.return_value = subprocess.CompletedProcess([], 0, stdout=accepted)
            reference.cns(self.scratch())
            recorded = json.loads(provenance.read_text())
            self.assertEqual(recorded["resources"]["zhuyin"]["sha256"], digest(resources[urls[1]]))
            self.assertEqual(recorded["sha256"], digest(accepted))
            self.assertEqual(recorded["rows"], 9)
            # The same release must adopt a corrected converter, e.g. a changed reading.
            accepted = b"fix-pair" * 9
            convert.return_value = subprocess.CompletedProcess([], 0, stdout=accepted)
            reference.cns(self.scratch())
            self.assertEqual(output.read_bytes(), accepted)
            last = provenance.read_bytes()
            self.assertEqual(json.loads(last)["sha256"], digest(accepted))
            resources[urls[1]] = archive("CNS_phonetic.txt", "partial release")
            convert.return_value = subprocess.CompletedProcess([], 0, stdout=b"new-pair")
            with self.assertRaisesRegex(ValueError, "coverage"):
                reference.cns(self.scratch())
        self.assertEqual(output.read_bytes(), accepted)
        self.assertEqual(provenance.read_bytes(), last)

    def test_invalid_geometry_rolls_back_all_outputs(self):
        path = self.data / "location/source.toml"
        path.write_text(self.boundary_spec)
        original = path.read_bytes()
        assets = ["location-boundaries.json", "location-districts.js"]
        for name in assets:
            (self.static / name).write_text("previous " + name)
        meta = {"datasetId": 7441, "publisherOID": reference.NLSC_OID, "license": "1", "modifiedDate": "2026-01-01", "distribution": [
            {"resourceFormat": "SHP", "resourceDownloadUrl": "https://www.tgos.tw/release.zip"}]}
        scratch = self.scratch()

        def build(*args, **kwargs):
            if args[0] == "cargo":
                self.assertNotEqual(path.read_bytes(), original)
                self.assertEqual((self.static / assets[0]).read_text(), "candidate " + assets[0])
                raise ValueError("existing district pin mismatches proposed polygons")
            for name in assets:
                (scratch / name).write_text("candidate " + name)

        with patch.object(reference, "catalogue", return_value=meta), \
                patch.object(reference, "download", return_value=archive("TOWN_MOI_1150101.shp", "polygon")), \
                patch.object(reference, "run", side_effect=build):
            with self.assertRaisesRegex(ValueError, "district pin"):
                reference.boundaries(scratch)
        self.assertEqual(path.read_bytes(), original)
        for name in assets:
            self.assertEqual((self.static / name).read_text(), "previous " + name)

    def test_nlsc_mirror_can_only_serve_its_verified_tgos_release(self):
        spec = (reference.ROOT / "data/location/source.toml").read_text()
        (self.data / "location/source.toml").write_text(spec)
        url = tomllib.loads(spec)["resource"]
        meta = {"datasetId": 7441, "publisherOID": reference.NLSC_OID, "license": "1", "modifiedDate": "2025-12-24 13:40:01", "distribution": [
            {"resourceFormat": "SHP", "resourceDownloadUrl": url}]}
        with patch.object(reference, "catalogue", return_value=meta), \
                patch.object(reference, "download", side_effect=[TimeoutError(), b"different bytes"]) as get:
            with self.assertRaisesRegex(ValueError, "differs"):
                reference.boundaries(self.scratch())
            self.assertEqual(get.call_args.args[1], {"whgis-nlsc.moi.gov.tw"})
        meta["modifiedDate"] = "2025-12-24 16:00:00"
        with patch.object(reference, "catalogue", return_value=meta), \
                patch.object(reference, "download", side_effect=TimeoutError()) as get:
            with self.assertRaisesRegex(ValueError, "matching verified edition"):
                reference.boundaries(self.scratch())
            get.assert_called_once()

    def test_retention_only_matches_a_fully_regenerated_edition_and_inputs(self):
        source = self.data / "location/source.toml"
        source.write_text(self.boundary_spec)
        proof = self.data / "weekly/township-geometry.json"
        meta = {"datasetId": 7441, "publisherOID": reference.NLSC_OID, "license": "1",
                "modifiedDate": "2026-01-01 12:00:00", "distribution": [
                    {"resourceFormat": "SHP", "resourceDownloadUrl": "https://www.tgos.tw/new.zip"}]}
        scratch = self.scratch()
        def build(*args, **kwargs):
            if args[0] != "cargo":
                for name in reference.BOUNDARY_ASSETS:
                    (scratch / name).write_text("regenerated " + name)
        with patch.object(reference, "catalogue", return_value=meta), patch.object(reference, "run", side_effect=build), \
                patch.object(reference, "download", return_value=archive("TOWN_MOI_1150101.shp", "shape")):
            self.assertEqual(reference.boundaries(scratch)["status"], "changed")
            self.assertEqual(reference.boundaries(scratch)["status"], "unchanged")
        ledger = self.data / "weekly/reference-checks.json"
        ledger.write_text('{"township-geometry":{"checked":"2026-01-02"}}')
        originals = {p: p.read_bytes() for p in [source, proof, ledger, *(self.static / n for n in reference.BOUNDARY_ASSETS)]}
        with patch.object(reference, "catalogue", return_value=meta), patch.object(reference, "download", side_effect=TimeoutError()):
            kept = reference.boundaries(scratch)
            self.assertEqual((kept["status"], kept["archive_verified_on"]), ("retained_verified_edition", "2026-01-02"))
            self.assertEqual({p: p.read_bytes() for p in originals}, originals)
            for p in [*(self.static / n for n in reference.BOUNDARY_ASSETS), self.data / "areas.toml"]:
                old = p.read_bytes()
                p.write_bytes((old.replace(b"taipei", b"new-id")) if p.suffix == ".toml" else b"modified")
                with self.subTest(path=p), self.assertRaisesRegex(ValueError, "matching verified edition"):
                    reference.boundaries(scratch)
                p.write_bytes(old)
            release = meta["modifiedDate"]
            meta["modifiedDate"] = "2026-01-01 13:00:00"
            with self.assertRaisesRegex(ValueError, "matching verified edition"):
                reference.boundaries(scratch)
            meta["modifiedDate"] = release
            proof.unlink()
            with self.assertRaisesRegex(ValueError, "matching verified edition"):
                reference.boundaries(scratch)
            proof.write_bytes(originals[proof])
        with patch.object(reference, "catalogue", return_value=meta), \
                patch.object(reference, "download", side_effect=HTTPError("url", 404, "gone", {}, None)):
            with self.assertRaises(HTTPError):
                reference.boundaries(scratch)
        with patch.object(reference, "catalogue", return_value=meta), patch.object(reference, "download", return_value=b"altered"):
            with self.assertRaisesRegex(ValueError, "digest changed"):
                reference.boundaries(scratch)

    def test_retention_keeps_archive_date_when_catalogue_is_checked(self):
        url = "https://data.gov.tw/dataset/7441"
        ledger = self.data / "weekly/reference-checks.json"
        ledger.write_text('{"township-geometry":{"checked":"2026-01-02"}}')
        before = ledger.read_bytes()
        args = ["weekly_reference", "--phase", "references", "--report", str(self.root / "report.json")]
        with patch.object(sys, "argv", args), patch.object(reference, "cns", return_value={"status": "skipped"}), \
                patch.object(reference, "regional", return_value={"status": "skipped"}), redirect_stdout(StringIO()), \
                patch.object(reference, "boundaries", return_value={"status": "retained_verified_edition"}):
            self.assertEqual(reference.main(), 0)
        self.assertEqual(ledger.read_bytes(), before)
        (self.data / "location/source.toml").write_text((reference.ROOT / "data/location/source.toml").read_text()
            .replace('app_updated = 2026-12-03', 'app_updated = 2025-12-25')
            .replace('app_checked = 2026-12-03', 'app_checked = 2025-12-25'))
        (self.data / "source-records.toml").write_text("source=[]")
        (self.data / "weekly/catalog.json").write_text('{"7441":{"checked":"2026-01-09","revised":"2025-12-24"}}')
        with patch.object(provenance, "source_uses", return_value={}):
            records = provenance.source_records(self.data, {"sources": []}, {"nlsc-township-boundaries": "2026-01-09T08:00:00Z"})
        self.assertEqual(records[url]["app_checked"], date(2026, 1, 2))
        self.assertEqual(records[url]["publisher_date_checked"], date(2026, 1, 9))

    def test_boundary_prevents_stale_and_future_editions(self):
        path = self.data / "location/source.toml"
        path.write_text(self.boundary_spec)
        original = path.read_bytes()
        for revised in ("2010-01-01", "2999-12-31"):
            meta = {"datasetId": 7441, "publisherOID": reference.NLSC_OID, "license": "1", "modifiedDate": revised, "distribution": [
                {"resourceFormat": "SHP", "resourceDownloadUrl": "https://www.tgos.tw/release.zip"}]}
            with self.subTest(revised=revised), patch.object(reference, "catalogue", return_value=meta), \
                    patch.object(reference, "download", return_value=archive("TOWN_MOI_1150101.shp", "polygon")), \
                    patch.object(reference, "run") as build:
                with self.assertRaises(ValueError):
                    reference.boundaries(self.scratch())
                build.assert_not_called()
                self.assertEqual(path.read_bytes(), original)


    def test_address_import_failure_restores_the_index_and_timetable(self):
        index = self.data / "stop-locations/chiayi-city.json"
        timetable = self.data / "snapshots/chiayi-city-reviewed-stop-schedule.json"
        for path in (index, timetable):
            path.parent.mkdir()
        index.write_text('{"points": {"original": {}}}')
        timetable.write_text("previous timetable")
        metadata = {"license": "1", "distribution": [
            {"resourceFormat": "CSV", "resourceDownloadUrl": "https://data.chiayi.gov.tw/register.csv"}]}

        def build(*args, **kwargs):
            if args[0] == "cargo":
                self.assertIn("new address", index.read_text())
                timetable.write_text("incomplete candidate")
                raise ValueError("invalid address")
            Path(args[-1]).write_text('{"points": {"new address": {}}}')

        with patch.object(reference, "catalogue", return_value=metadata), \
                patch.object(reference, "download", return_value=b"address data"), \
                patch.object(reference, "run", side_effect=build):
            with self.assertRaisesRegex(ValueError, "invalid address"):
                reference.address_register(self.scratch(), "chiayi-city")
        self.assertEqual(json.loads(index.read_text()), {"points": {"original": {}}})
        self.assertEqual(timetable.read_text(), "previous timetable")

    def test_future_taichung_address_month_is_rejected_before_register_download(self):
        index = self.data / "stop-locations/taichung.json"
        index.parent.mkdir()
        index.write_text('{"edition":"2026-10","points":{}}')
        listing = "https://newdatacenter.taichung.gov.tw/releases.csv"
        metadata = {"license": "1", "distribution": [{"resourceFormat": "CSV", "resourceDownloadUrl": listing}]}
        def download(url, *args):
            self.assertEqual(url, listing)
            return ("縣市別代碼,檔案名稱,檔案格式,地圖網址\n"
                    "66000,臺中市999年11月GIS門牌號碼,csv,https://drive.google.com/file/d/publisherfile/view").encode()
        with patch.object(reference, "catalogue", return_value=metadata), patch.object(reference, "download", side_effect=download):
            with self.assertRaises(ValueError):
                reference.address_register(self.scratch(), "taichung")


    def test_reference_dates_reach_the_sources_panel_after_a_partial_run(self):
        ledger = self.data / "weekly/reference-checks.json"
        ledger.write_text(json.dumps({
            "cns-character-readings": {"checked": "2026-12-04", "updated": "2026-12-03"},
            "regional-readings/Taiwanese.ods": {"checked": "2026-12-04", "updated": "2026-12-03"},
            "regional-readings/Sixian.ods": {"checked": "2026-12-04", "updated": "2026-12-03"},
            "chiayi-city-address-register": {"checked": "2026-12-04"},
        }))
        editions = self.data / "weekly/regional-readings.json"
        resources = {"Taiwanese.ods": {"sha256": "first"}, "Sixian.ods": {"sha256": "original"}}
        editions.write_text(json.dumps({"resources": resources}))
        def update_regional(_):
            resources["Taiwanese.ods"] = {"sha256": "replacement"}
            editions.write_text(json.dumps({"resources": resources}))
            return {"status": "changed"}
        args = ["weekly_reference", "--phase", "references", "--report", str(self.root / "report.json")]
        with patch.object(sys, "argv", args), patch.object(reference, "datetime") as clock, \
                patch.object(reference, "cns", side_effect=ValueError("unavailable")), \
                patch.object(reference, "boundaries", return_value={"status": "unchanged"}), \
                patch.object(reference, "regional", side_effect=update_regional), redirect_stdout(StringIO()):
            clock.now.return_value = datetime(2026, 12, 11)
            self.assertEqual(reference.main(), 1)
        actual = json.loads(ledger.read_text())
        self.assertEqual(actual["cns-character-readings"]["checked"], "2026-12-04")
        self.assertEqual(actual["chiayi-city-address-register"], {"checked": "2026-12-04"})
        self.assertEqual(actual["township-geometry"], {"checked": "2026-12-11"})
        self.assertEqual(actual["regional-readings/Taiwanese.ods"], {"checked": "2026-12-11", "updated": "2026-12-11"})
        self.assertEqual(actual["regional-readings/Sixian.ods"], {"checked": "2026-12-11", "updated": "2026-12-03"})
        # Exercise the reader used in release builds; both resources should appear even
        # in an otherwise empty source-use fixture, with human publisher dates intact.
        (self.data / "location/source.toml").write_text((reference.ROOT / "data/location/source.toml").read_text())
        (self.data / "source-records.toml").write_text("".join(
            f'[[source]]\nurl="https://example.tw/{label}"\ntitle="{label}"\n'
            f'weekly_reference="regional-readings/{label}.ods"\napp_updated=2026-12-03\napp_checked=2026-12-04\n'
            'publisher_updated=2026-11-30\n' for label in ("Taiwanese", "Sixian")))
        with patch.object(provenance, "source_uses", return_value={}):
            records = provenance.source_records(self.data, {"sources": []}, {})
        for label, expected in (("Taiwanese", 11), ("Sixian", 3)):
            row = records["https://example.tw/" + label]
            self.assertEqual(row["app_checked"], date(2026, 12, 11))
            self.assertEqual(row["app_updated"], date(2026, 12, expected))
            self.assertEqual(row["publisher_date_checked"], date(2026, 12, 4))
            self.assertEqual(row["publisher_updated"], date(2026, 11, 30))
            self.assertEqual((row["topics"], row["areas"]), (["dataset"], ["national"]))


class SourceCatalogue(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.data = Path(temp.name)
        (self.data / "location").mkdir()
        (self.data / "location/source.toml").write_text('catalog = "https://data.gov.tw/dataset/7441"\n')
        (self.data / "source-records.toml").write_text("".join(
            f'[[source]]\nurl = "https://data.gov.tw/dataset/{id}"\n' for id in ("100", "200", "300")))
        (self.data / "sources.toml").write_text(
            '[access.retired]\nautomated="withdrawn"\n[[source]]\ncatalog="https://data.gov.tw/dataset/300"\naccess="retired"\n')

    def test_partial_run_preserves_last_success_and_redacts_catalogue_tokens(self):
        date1, date2 = date(2026, 12, 1), date(2026, 12, 4)
        editions = {id: {"title": "Municipal register", "license": "1", "modifiedDate": "2026-11-30", "distribution": [
            {"resourceFormat": "JSON", "resourceDownloadUrl": f"https://example.tw/{id}?api_key=test-token&format=json"}]}
                    for id in ("100", "200", "7441")}
        called = set()

        def fetch(id):
            called.add(id)
            if isinstance(editions[id], Exception):
                raise editions[id]
            return editions[id]

        report = catalog.verify_sources(self.data, date1, fetch)
        path = self.data / "weekly/catalog.json"
        saved = json.loads(path.read_text())
        self.assertEqual(report["catalog-300"]["status"], "withdrawn")
        self.assertNotIn("300", called)
        self.assertNotIn("test-token", path.read_text())
        self.assertNotIn("test-token", json.dumps(report))
        editions["100"]["modifiedDate"] = "2026-12-04"
        editions["200"] = OSError("Publisher unavailable")
        report = catalog.verify_sources(self.data, date2, fetch)
        current = json.loads(path.read_text())
        self.assertEqual(report["catalog-100"]["status"], "changed")
        self.assertEqual(current["100"]["checked"], "2026-12-04")
        self.assertEqual(report["catalog-200"]["status"], "failed")
        self.assertEqual(current["200"], saved["200"])
        self.assertEqual(report["catalog-7441"]["status"], "unchanged")
        self.assertEqual(current["7441"]["checked"], "2026-12-04")

    def test_catalogue_does_not_advance_an_unverified_future_publication(self):
        today = date(2026, 12, 4)
        def metadata(id):
            return {"title": "Register", "license": "1", "modifiedDate": "2026-12-05" if id == "100" else "2026-12-04",
                    "distribution": [{"resourceFormat": "CSV", "resourceDownloadUrl": "https://example.tw/release"}]}
        report = catalog.verify_sources(self.data, today, metadata)
        current = json.loads((self.data / "weekly/catalog.json").read_text())
        self.assertEqual(report["catalog-100"]["status"], "failed")
        self.assertNotIn("100", current)
        self.assertEqual(current["200"]["revised"], "2026-12-04")

    def test_upcoming_assignments_and_district_calendar_dates(self):
        (self.data / "areas.toml").write_text('''[[area]]
id = "example"
[[area.assigned_trips]]
route_id = "expired"
review_until = 2026-12-01
[[area.assigned_trips]]
route_id = "due"
review_until = 2027-01-08
[[area.assigned_trips]]
route_id = "future"
review_until = 2027-01-09
''')
        calendars = self.data / "calendars"
        calendars.mkdir()
        (calendars / "due.toml").write_text('[[district.event]]\ndates = ["2026-12-06", "2026-12-10"]\n')
        (calendars / "covered.toml").write_text('[[district.exception]]\ndates = ["2027-01-08"]\n')
        (calendars / "empty.toml").write_text('weekdays = [1, 2, 3]\n')
        notices = catalog.review_deadlines(self.data, date(2026, 12, 4))
        self.assertEqual(set(notices), {"example-assignment-expired", "example-assignment-due", "due-calendar", "empty-calendar"})
        self.assertIn("2026-12-10", notices["due-calendar"]["detail"])

    def test_missing_street_assignment_reports_a_review(self):
        (self.data / "areas.toml").write_text('[[area]]\nid = "chiayi-city"\nchiayi_street_review = "chiayi-guohua"\n')
        result = catalog.review_deadlines(self.data, date(2026, 12, 4))
        self.assertEqual(result["chiayi-city-assignment-chiayi-guohua"]["status"], "review_required")

    def test_taoyuan_picker_and_shape_share_one_notice_per_route_and_deadline(self):
        published = catalog.ROOT / "data"
        areas = (published / "areas.toml").read_bytes()
        (self.data / "areas.toml").write_bytes(areas)
        taoyuan = next(a for a in tomllib.loads(areas.decode())["area"] if a["id"] == "taoyuan")
        shapes = self.data / "street-shapes"
        shapes.mkdir()
        self.assertTrue({"H33420001", "H33620005"} <= {p["route"] for p in taoyuan["official_stop_pickers"]})
        for picker in taoyuan["official_stop_pickers"]:
            route = picker["route"]
            path = shapes / f"taoyuan-{route}-{picker['stream']}.json"
            shape = json.loads((published / "street-shapes" / path.name).read_bytes())
            path.write_text(json.dumps(shape))
            shape_date = date.fromisoformat(shape["valid_through"])
            shape_notice = catalog.review_deadlines(self.data, shape_date)[f"taoyuan-route-{route}-{shape_date}"]
            self.assertIn("street shape", shape_notice["detail"])

            # Exercise both joint and independent renewals even after their published dates diverge.
            deadline = date.fromisoformat(picker["review_through"])
            shape["valid_through"] = str(deadline)
            path.write_text(json.dumps(shape))
            key = f"taoyuan-route-{route}-{deadline}"
            first_notice = deadline - timedelta(days=35)
            self.assertNotIn(key, catalog.review_deadlines(self.data, first_notice - timedelta(days=1)))
            notice = catalog.review_deadlines(self.data, first_notice)[key]
            self.assertEqual(notice["status"], "review_required")
            self.assertIn("official stop picker and street shape", notice["detail"])
            self.assertEqual(notice["sources"], [taoyuan["tracker_url"]])

            # Renew only the shape. The picker still needs its own check this week.
            shape["valid_through"] = str(deadline + timedelta(days=7))
            path.write_text(json.dumps(shape))
            due = catalog.review_deadlines(self.data, first_notice)
            self.assertIn("official stop picker", due[key]["detail"])
            self.assertNotIn("street shape", due[key]["detail"])
            self.assertEqual([k for k in due if k.startswith(f"taoyuan-route-{route}-")], [key])


if __name__ == "__main__":
    unittest.main()
