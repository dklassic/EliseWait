from copy import deepcopy
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
proof = import_module("ministry_repeated_weekdays")
weekdays = import_module("ministry_route_weekdays")


class RepeatedWeekdayReviewTest(unittest.TestCase):
    dbid = "111"
    info = dict(
        area="臺北市",
        district="中山區",
        code="R1",
        label="試驗線",
        checked="2026-12-04",
        sha256="a" * 64,
        repeated_numbers=[1],
        stops=[[1, "溪邊", "07:00", "101"], [1, "公園", "08:00", "102"]],
    )

    def html(self):
        rows = [[1, "溪邊", "7:00", "一、四", "無", "二"], [1, "公園", "08:00", "五", "二", "無"]]
        metadata = "<dt>縣市別</dt><dd>臺北市</dd><dt>鄉鎮市區</dt><dd>中山區</dd><dt>清運路線序號</dt><dd>R1</dd><dt>清運路線名稱</dt><dd>試驗線</dd>"
        header = "".join(f"<th>{n}</th>" for n in proof.schedule.COLUMNS)
        printed = "".join("<tr>" + "".join(f"<td>{v}</td>" for v in row) + "</tr>" for row in rows)
        return f'<a href="?ddsPageID=LINEINFO&dbid=111">路線</a>{metadata}<tr>{header}</tr>{printed}'.encode()

    def test_full_independent_identity_is_required_and_publication_dates_are_preserved(self):
        raw = self.html()
        r = proof.certified_page(raw, self.dbid, "2026-12-03", self.info)
        self.assertEqual(r["sha256"], sha256(raw).hexdigest())
        self.assertEqual(
            r["cards"], [["101", 1, "溪邊", "07:00", [1, 4], [], [2]], ["102", 1, "公園", "08:00", [5], [2], []]]
        )
        self.assertEqual((r["checked"], r["diagram_checked"]), ("2026-12-03", "2026-12-04"))
        for raw, changed in [
            (raw.replace("公園".encode(), "公所".encode()), self.info),
            (raw.replace(b"08:00", b"08:01"), self.info),
            (raw + b'<a data-page="2"></a>', self.info),
            # The visible URL alone can identify a second page even when the data-page attribute is absent.
            (raw + b'<a class="page-link" href="/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&amp;dbid=111&amp;p=2">2</a>', self.info),
            (raw + b'<a class="page-link" href="https://elsewhere.example/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&amp;dbid=111&amp;p=1">1</a>', self.info),
            (raw.replace(b"dbid=111", b"dbid=222"), self.info),
            (raw.replace(b'href="?', b'href="https://elsewhere.example/?'), self.info),
            (raw.replace(b"R1", b"R2"), self.info),
            (raw, self.info | {"checked": "2026-12-10"}),
            (raw, self.info | {"stops": self.info["stops"] + [[1, "新站", "09:12", "103"]]}),
            (raw, self.info | {"stops": [[1, "溪邊", "07:00", "101"], [1, "溪邊", "07:00", "102"]]}),
        ]:
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                proof.certified_page(raw, self.dbid, "2026-12-03", changed)

    def test_reversed_print_order_keeps_each_weekday_on_the_named_card(self):
        # Tanzi B42710013 reverses several pairs in its two publications.
        diagram = self.info | {"stops": list(reversed(self.info["stops"]))}
        review = proof.certified_page(self.html(), self.dbid, "2026-12-04", diagram)
        by_id = {row[0]: row[-3:] for row in review["cards"]}
        self.assertEqual(by_id, {"101": [[1, 4], [], [2]], "102": [[5], [2], []]})

    def test_capture_receipt_replaces_old_evidence_and_checked_empty_table_withdraws(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = root / "data"
            data.mkdir()
            (data / "collection-route-directory.json").write_text("{}")
            archive = root / "capture"
            (archive / "html").mkdir(parents=True)
            (archive / "receipts" / self.dbid).mkdir(parents=True)
            output = data / proof.FILENAME
            raw = self.html()
            digest = sha256(raw).hexdigest()
            (archive / "html" / (digest + ".html")).write_bytes(raw)
            review = {
                self.dbid: dict(sha256=digest, reason="repeated_stop_number", received="2026-12-04T21:00:00+08:00")
            }
            (archive / "review.json").write_text(json.dumps(review))

            def stage():
                with (
                    patch.object(proof, "ROOT", root),
                    patch.object(proof, "load_card_edition", return_value={"routes": {self.dbid: self.info}}),
                    patch.object(sys, "argv", ["reconcile", "--capture", str(archive), "--output", str(output)]),
                ):
                    proof.main()
                return json.loads(output.read_text())["routes"]

            self.assertEqual(stage()[self.dbid]["checked"], "2026-12-04")
            (archive / "review.json").write_text("{}")
            (archive / "receipts" / self.dbid / "2026-12-05-1.json").write_text(
                json.dumps({"checked": "2026-12-05", "empty_timetable": True})
            )
            self.assertEqual(stage(), {})

    def test_only_exact_current_card_can_receive_days_and_local_corrections_win(self):
        r = proof.certified_page(self.html(), self.dbid, "2026-12-03", self.info)
        with TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / proof.FILENAME).write_text(json.dumps({"version": 1, "routes": {self.dbid: r}}))
            self.assertEqual(proof.load_certified_tables(data, {self.dbid: self.info | {"sha256": "b" * 64}}), {})
            tables = proof.load_certified_tables(data, {self.dbid: self.info})
            for stops, count in [
                (deepcopy(self.info["stops"]), 2),
                ([[1, "公園", "08:00", "101"]], 0),
                ([[1, "公園", "08:00", "row-1-000000000000"]], 0),
                ([[1, "公園", "08:00", "102", {"prefer_local": True}]], 0),
            ]:
                entry = ["中山區", "", "R1", "試驗線", self.dbid, None, stops]
                self.assertEqual(weekdays.attach_weekdays([entry], tables), count)
                if count:
                    self.assertEqual(stops[1][4]["material_days"]["days"]["general"], [5])
                    self.assertEqual(stops[0][4]["material_days"]["checked"], "2026-12-03")
