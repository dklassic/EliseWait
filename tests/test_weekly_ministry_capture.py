from datetime import datetime, timezone
from email.utils import format_datetime
from importlib import import_module
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
capture = import_module("capture_ministry_routes")


class MinistryCaptureTest(unittest.TestCase):
    id = "12345"

    def test_visible_pager_is_bound_to_the_registered_public_route(self):
        base = capture.route_url(self.id)
        link = base + "&p=2"
        html = f'<a href="{link}" class="page-link">2</a><a href="{base}&p=9">unrelated</a>'
        pager = capture.Pager(self.id)
        pager.feed(html)
        self.assertEqual(pager.links, {2: link})
        for target in (
            link.replace(self.id, "6789"),
            link.replace("LINEINFO", "LINEPIC"),
            link + "&x=2",
            link.replace(capture.HOST, "elsewhere.example"),
            link.replace(capture.PATH, "/dispCore/pmCustom/Route_Cont.aspx"),
        ):
            with self.subTest(target=target), self.assertRaises(ValueError):
                capture.Pager(self.id).feed(f'<a class="page-link" href="{target}">next</a>')
        page = dict(checked="2026-12-04", total=4, links={"2": link})
        self.assertEqual(capture.job(self.id, {1: page}, "2026-12-04"), (2, link))
        with self.assertRaisesRegex(ValueError, "no published pager"):
            capture.job(self.id, {1: page, 2: page}, "2026-12-04")
        self.assertEqual(capture.job(self.id, {1: page}, "2026-12-05"), (1, base))

    def test_backoff_and_the_gate_persist_across_independent_readers(self):
        with tempfile.TemporaryDirectory() as tmp:
            gate = Path(tmp) / "shared.json"
            now = [1000.0]
            starts = []
            replies = iter(
                [
                    (200, "text/html", None, b"one", None),
                    (429, "text/plain", "180", b"", None),
                    (200, "text/html", None, b"two", None),
                ]
            )

            def sleep(delay):
                now[0] += delay

            def get(url):
                starts.append(now[0])
                return next(replies)

            def read():
                return capture.gated_get(
                    gate, capture.route_url(self.id), getter=get, clock=lambda: now[0], sleep=sleep
                )

            self.assertEqual(read()[0], 200)
            self.assertEqual(read()[0], 429)
            self.assertAlmostEqual(starts[1] - starts[0], 1.8)
            with self.assertRaisesRegex(RuntimeError, "backoff"):
                read()
            self.assertEqual(len(starts), 2)
            now[0] += 181
            self.assertEqual(read()[0], 200)
            stamp = datetime.fromtimestamp(1400, timezone.utc)
            self.assertEqual(capture.retry_deadline(format_datetime(stamp, usegmt=True), 1000), 1400)

    def test_spread_first_pages_and_refuse_to_follow_redirects(self):
        directory = {
            "areas": {
                "A": [["town", "", "r", "R", "11"], ["town", "", "r2", "R2", "12"]],
                "B": [["place", "", "r3", "R3", "13"]],
            }
        }
        index = {
            "11": ("A", "縣", "town", "r", "R"),
            "12": ("A", "縣", "town", "r2", "R2"),
            "13": ("B", "市", "place", "r3", "R3"),
        }
        self.assertEqual(capture.priority_order(directory, {}, {}, index, "districts", ["13", "11"]), ["13", "11"])
        self.assertEqual(
            capture.route_order(directory, {"11": {1: {"total": 1, "checked": "2026-12-04"}}}, {}, True), ["13"]
        )
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp)
            options = SimpleNamespace(kind="timetable", gate=archive / "gate.json", limit=2, wait_retry=False)
            with patch.object(capture, "gated_get", return_value=(302, "text/html", None, b"", "/500.htm")) as get:
                capture.capture(archive, index, {}, {}, options, ["13", "11"])
            self.assertEqual(
                [call.args[1] for call in get.call_args_list], [capture.route_url("13"), capture.route_url("11")]
            )
            self.assertEqual(set(json.loads((archive / "review.json").read_text())), {"11", "13"})
            self.assertEqual(json.loads((archive / "manifest.json").read_text()), [])

    def test_timetable_resume_reuses_pages_and_rejects_conflicting_rows(self):
        index = {self.id: ("area", "縣", "鄉", "C01", "河岸")}
        metadata = "<dt>縣市別</dt><dd>縣</dd><dt>鄉鎮市區</dt><dd>鄉</dd><dt>清運路線序號</dt><dd>C01</dd><dt>清運路線名稱</dt><dd>河岸</dd>"
        base = capture.route_url(self.id)

        def page(number, ordinal):
            header = "".join(f"<th>{name}</th>" for name in capture.schedule.COLUMNS)
            cells = "".join(f"<td>{v}</td>" for v in [ordinal, "民生街", "13:00", "一、五", "一、五", "無"])
            links = "".join(
                f'<li class="{("active" if n == number else "")}"><a class="page-link" data-page="{n}" href="{base}&p={n}">{n}</a></li>'
                for n in (1, 2)
            )
            return f"{metadata}<table><tr>{header}</tr><tr>{cells}</tr></table>{links}".encode()

        for duplicate in (False, True):
            with self.subTest(duplicate=duplicate), tempfile.TemporaryDirectory() as tmp:
                archive = Path(tmp)
                options = SimpleNamespace(kind="timetable", gate=archive / "gate.json", limit=1, wait_retry=False)

                def run(raw):
                    records = capture.accepted(archive, index, "timetable")
                    with patch.object(
                        capture, "gated_get", return_value=(200, "text/html", None, raw, None)
                    ) as get:
                        capture.capture(archive, index, records, {}, options, [self.id])
                    return [call.args[1] for call in get.call_args_list]

                self.assertEqual(run(page(1, 1)), [base])
                self.assertEqual(len(json.loads((archive / "manifest.json").read_text())), 1)
                self.assertEqual(run(page(2, 1 if duplicate else 2)), [base + "&p=2"])
                manifest = json.loads((archive / "manifest.json").read_text())
                if duplicate:
                    review = json.loads((archive / "review.json").read_text())[self.id]
                    self.assertTrue(review["withdraw"])
                    self.assertEqual(review["reason"], "repeated_stop_number")
                    self.assertEqual(manifest, [])
                    continue
                self.assertEqual(len(manifest), 2)
                rows = [
                    capture.read_page((archive / m["file"]).read_bytes(), index, m["checked"])[2]["rows"][0]
                    for m in manifest
                ]
                self.assertEqual([r[0] for r in rows], [1, 2])
                self.assertEqual(rows[0][3:], [[1, 5], [1, 5], []])
                self.assertEqual(run(b"no further requests"), [])

    def test_published_route_mismatch_is_quarantined_and_an_unidentified_page_pauses(self):
        records = {
            "6351454692": ("miaoli", "苗栗縣", "通霄鎮", "K35720006", "夜間"),
            "111": ("example", "縣", "鄉", "TEST", "路線"),
        }
        names = ("縣市別", "鄉鎮市區", "清運路線序號", "清運路線名稱")
        meta = "".join(
            f"<dt>{k}</dt><dd>{v}</dd>" for k, v in zip(names, ("苗栗縣", "通霄鎮", "K35720006", "日間"))
        )
        other = f'<a href="{capture.route_url("6351454692")}">路線</a>{meta}'.encode()
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp)
            args = SimpleNamespace(kind="timetable", gate=archive / "gate", limit=2, wait_retry=False)
            responses = [(200, "text/html", None, other, None), (200, "text/html", None, b"Maintenance", None)]
            with (
                patch.object(capture, "gated_get", side_effect=responses) as get,
                self.assertRaisesRegex(RuntimeError, "Unrecognized"),
            ):
                capture.capture(archive, records, {}, {}, args, list(records))
            self.assertEqual(get.call_count, 2)
            review = json.loads((archive / "review.json").read_text())
            self.assertEqual(list(review), ["6351454692"])
            rejected = review["6351454692"]
            self.assertTrue(rejected["withdraw"])
            self.assertEqual(
                rejected["identity_differences"], {"清運路線名稱": {"directory": "夜間", "publication": "日間"}}
            )
            self.assertEqual((archive / "html" / (rejected["sha256"] + ".html")).read_bytes(), other)
            self.assertEqual(json.loads((archive / "manifest.json").read_text()), [])

    def test_recognized_repeated_and_empty_tables_do_not_interrupt_the_next_registered_route(self):
        names = ("縣市別", "鄉鎮市區", "清運路線序號", "清運路線名稱")
        index = {
            "111": ("area", "測試縣", "區", "R1", "公園"),
            "222": ("area", "測試縣", "區", "R2", ""),
            "333": ("area", "測試縣", "區", "R3", "街道"),
            "444": ("area", "測試縣", "區", "R4", "市場"),
        }

        def page(dbid, body):
            meta = "".join(f"<dt>{k}</dt><dd>{v}</dd>" for k, v in zip(names, index[dbid][1:]))
            header = "".join(f"<th>{c}</th>" for c in capture.schedule.COLUMNS)
            return f'<a href="{capture.route_url(dbid)}">路線</a>{meta}<tr>{header}</tr>{body}'.encode()

        def cells(addr):
            return "<tr>" + "".join(f"<td>{v}</td>" for v in (1, addr, "12:00", "一", "一", "無")) + "</tr>"

        duplicate = page("111", cells("水池旁") + cells("公園門口"))
        with self.assertRaises(capture.schedule.RepeatedStopNumber):
            capture.describe(duplicate, index, "2026-12-04", expected=("111", 1))
        raw = [
            duplicate,
            page("222", ""),
            page("333", "<tr><td>請洽清潔隊</td></tr>"),
            page("444", cells("市場前")),
        ]
        responses = [(200, "text/html", None, b, None) for b in raw]
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp)
            options = SimpleNamespace(kind="timetable", gate=archive / "gate", limit=4, wait_retry=False)
            with patch.object(capture, "gated_get", side_effect=responses) as get:
                capture.capture(archive, index, {}, {}, options, list(index))
            self.assertEqual(get.call_count, 4)
            review = json.loads((archive / "review.json").read_text())
            self.assertEqual(
                {k: r["reason"] for k, r in review.items()},
                {"111": "repeated_stop_number", "333": "unreconciled_publication"},
            )
            self.assertTrue(all(r["withdraw"] for r in review.values()))
            accepted = capture.accepted(archive, index, "timetable")
            self.assertEqual(set(accepted), {"222", "444"})
            self.assertTrue(accepted["222"][1]["empty_timetable"])
            self.assertNotIn("empty_timetable", accepted["444"][1])
            self.assertIsNone(capture.job("222", accepted["222"], "2026-12-04"))
            self.assertEqual(len(json.loads((archive / "manifest.json").read_text())), 2)

        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp)
            options = SimpleNamespace(kind="timetable", gate=archive / "gate", limit=2, wait_retry=False)
            with (
                patch.object(capture, "gated_get", return_value=responses[-1]) as get,
                self.assertRaisesRegex(RuntimeError, "different IDs"),
            ):
                capture.capture(archive, index, {}, {}, options, ["111", "222"])
            self.assertEqual(get.call_count, 1)
            self.assertFalse((archive / "review.json").exists())
            self.assertEqual(json.loads((archive / "manifest.json").read_text()), [])

    def test_blank_hengchun_template_requires_both_self_links_six_empty_fields_and_no_data(self):
        dbid = "6851492040"
        index = {dbid: ("pingtung", "屏東縣", "恆春鎮", "T94610013", "測試路線")}
        fields = ("縣市別", "鄉鎮市區", "清運路線序號", "清運路線名稱", "清運方式", "清運車輛車號")
        meta = "".join(f"<dt>{name}</dt><dd></dd>" for name in fields)
        plain = (
            "".join(f'<a href="{capture.route_url(dbid, kind)}">資料</a>' for kind in ("diagram", "timetable"))
            + meta
        )
        for sample, accepted in [
            (plain, True),
            (plain + "<tr><td>待填資料</td></tr>", False),
            (plain.replace("LINEPIC", "OTHER"), False),
            (plain.replace("清運車輛車號", "其他"), False),
            (plain.replace(capture.HOST, "example.org"), False),
        ]:
            with self.subTest(accepted=accepted), tempfile.TemporaryDirectory() as tmp:
                archive = Path(tmp)
                opts = SimpleNamespace(kind="timetable", gate=archive / "gate", limit=1, wait_retry=False)
                with patch.object(
                    capture, "gated_get", return_value=(200, "text/html", None, sample.encode(), None)
                ):
                    if not accepted:
                        with self.assertRaises(RuntimeError):
                            capture.capture(archive, index, {}, {}, opts, [dbid])
                        self.assertFalse((archive / "review.json").exists())
                        continue
                    capture.capture(archive, index, {}, {}, opts, [dbid])
                reason = json.loads((archive / "review.json").read_text())[dbid]
                self.assertEqual(reason["reason"], "blank_route_record")
                self.assertTrue(reason["withdraw"])
                self.assertEqual(json.loads((archive / "manifest.json").read_text()), [])

    def test_diagram_receipts_remain_compatible_and_detect_corruption(self):
        sample = (
            '<a href="/dispPageBox/trans.aspx?ddsPageID=LINEPIC&amp;dbid=12345">diagram</a>'
            "<dt>縣市別</dt><dd>A</dd><dt>鄉鎮市區</dt><dd>B</dd>"
            "<dt>清運路線序號</dt><dd>C</dd><dt>清運路線名稱</dt><dd>D</dd>"
            '<ul class="routeMenu"><li><span class="num">1</span><span class="time">15:30</span>'
            '<a class="btn-mfp" href="/dispCore/pmCustom/Route_Cont.aspx?dbid=54321">民生路</a></li></ul>'
        ).encode()
        index = {self.id: ("a", "A", "B", "C", "D")}
        r = capture.describe(sample, index, "2026-12-04", (self.id, 1), "diagram")
        r.update(kind="diagram", received="2026-12-04T14:15:00+08:00")
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp)
            capture.save_page(archive, r, sample)
            records = capture.accepted(archive, index, "diagram")
            capture.manifest(archive, records, "diagram")
            text = json.loads((archive / "receipts.jsonl").read_text())
            self.assertEqual(
                (text["id"], text["saved"], text["received"], text["bytes"]),
                (self.id, True, r["received"], len(sample)),
            )
            self.assertEqual((archive / "html" / "12345.html").read_bytes(), sample)
            (archive / "html" / "12345.html").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "differs"):
                capture.accepted(archive, index, "diagram")
