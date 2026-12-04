from copy import deepcopy
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from ministry_route_weekdays import assemble, attach_weekdays, load_weekday_tables, material_source_counts, read_page


class MinistryWeekdayTest(unittest.TestCase):
    dbid = "6091449821"
    index = {dbid:("hsinchu-county", "新竹縣", "竹北市", "J30220008", "竹北006晚上")}
    entry = ["竹北市", "沿線清運(不落地)", "J30220008", "竹北006晚上", dbid, None]
    addr = "中正西路 261巷"

    def html(self):
        headers = ["清運序", "清運點名稱描述", "清運時間", "一般垃圾", "廚餘回收", "資源回收"]
        fields = ["1", self.addr, "17:50", "一、二、四、五、六", "二、四、六", "二、四、六"]
        return (f'<a href="?ddsPageID=LINEINFO&amp;dbid={self.dbid}">路線資訊</a>'
                '<dt>縣市別</dt><dd>新竹縣</dd><dt>鄉鎮市區</dt><dd>竹北市</dd>'
                '<dt>清運路線序號</dt><dd>J30220008</dd><dt>清運路線名稱</dt><dd>竹北006晚上</dd>'
                '<tr>'+''.join(f'<th>{v}</th>' for v in headers)+'</tr>'
                '<tr>'+''.join(f'<td>{v}</td>' for v in fields)+'</tr>').encode()

    def test_material_read_counts_require_identified_rows_and_valid_published_page_digests(self):
        dbid, number, page = read_page(self.html(), self.index, "2026-12-04")
        table = assemble({dbid:[(number, page)]}, self.index)["hsinchu-county"][dbid]
        totals = material_source_counts([self.entry], {dbid:table}, {})
        self.assertEqual((totals["complete_ordinary_routes"], totals["printed_ordinary_rows"]), (1, 1))
        self.assertEqual(material_source_counts([self.entry], {dbid:table | {"rows":[]}}, {})["ordinary_routes"], 0)
        replaced = material_source_counts([self.entry], {dbid:table}, {dbid:{"rows":table["rows"]}})
        self.assertEqual((replaced["ordinary_routes"], replaced["certified_repeated_cards"]), (0, 1))
        for edits in ({"district":"其他區"}, {"pages":{"1":"invalid"}}, {"pages":{}}, {"pages":{"2":"a" * 64}}):
            with self.assertRaises(ValueError):
                material_source_counts([self.entry], {dbid:table | edits}, {})

    def test_identity_requires_the_registered_ministry_route_and_all_labels(self):
        for part, replacement in [("新竹縣", "新竹市"), ("竹北市", "新埔鎮"), ("J30220008", "X88020001"),
                                  ("竹北006晚上", "竹北006回收"), (self.dbid, "1"), ("一般垃圾", "回收車")]:
            with self.subTest(field=part), self.assertRaises(ValueError):
                read_page(self.html().decode().replace(part, replacement).encode(), self.index, "2026-12-03")

    def test_partial_newer_edition_cannot_restore_an_older_page_or_conflict(self):
        dbid, _, old = read_page(self.html(), self.index, "2026-12-03")
        new = deepcopy(old) | {"checked":"2026-12-04", "total":2}
        new["rows"][0][0] = 51
        release = assemble({dbid:[(1, old), (2, new)]}, self.index)["hsinchu-county"][dbid]
        self.assertEqual((release["checked"], set(release["pages"]), release["rows"][0][0]), ("2026-12-04", {"2"}, 51))
        with self.assertRaises(ValueError):
            assemble({dbid:[(2, new), (2, new | {"rows":[]})]}, self.index)

    def test_exact_observed_rows_get_days_only_and_local_corrections_win(self):
        dbid, n, page = read_page(self.html(), self.index, "2026-12-03")
        tables = assemble({dbid:[(n, page)]}, self.index)["hsinchu-county"]
        original = [1, self.addr, "17:50", "12345"]
        for variant in ([2, *original[1:]], [1, self.addr+"口", *original[2:]], [1, self.addr, "17:51", original[3]],
                        original+[{"prefer_local":True}], original+[{"materials":{}}], original+[{"variants":[]}],
                        original+[{"local":"retired"}]):
            self.assertEqual(attach_weekdays([self.entry+[[variant]]], tables), 0)
        self.assertEqual(attach_weekdays([self.entry+[[original[:],original[:]]]], tables), 0)
        info = {"local":"current"}
        entry = self.entry+[[original+[info]]]
        local = {"id":"current","days":{"garbage":[1,2,4,5,6],"food":[2,4,6],"recycling":[2,4,6]}}
        self.assertEqual(attach_weekdays([entry], tables, [local | {"time_basis":"departure"}]), 0)
        self.assertEqual(attach_weekdays([entry], tables, [local | {"days_correction":{"garbage":{}}}]), 0)
        self.assertEqual(attach_weekdays([entry], tables, [local | {"days":local["days"] | {"food":[]}}]), 0)
        self.assertEqual(attach_weekdays([entry], tables, [local]), 1)
        evidence = info["material_days"]
        self.assertEqual(evidence, {"source":"https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid="+dbid,
                                    "checked":"2026-12-03","days":{"general":[1,2,4,5,6],"food":[2,4,6],"recycling":[2,4,6]}})

    def test_fallback_pilot_uses_printed_pickups_and_excludes_cleaning_team_departures(self):
        dalin = load_weekday_tables(ROOT/"data", "chiayi-county")["6591465170"]
        lugu = load_weekday_tables(ROOT/"data", "nantou")["6091464025"]
        self.assertEqual((dalin["checked"], lugu["checked"]), ("2026-12-05", "2026-12-05"))
        self.assertEqual((len(dalin["pages"]), len(lugu["pages"])), (5, 6))
        self.assertEqual(dalin["rows"][0], [1, "嘉義縣大林鎮甘蔗崙89-18號", "13:00", [1,5], [1,5], []])
        self.assertEqual(lugu["rows"][0], [2, "中正路一段230號", "13:29", [1,3,5], [1,3,5], [1,3,5]])
        for address in ("清潔隊出發", "中正路一段236巷3號清潔隊出發"):
            raw = self.html().decode().replace(self.addr, address).encode()
            self.assertEqual(read_page(raw, self.index, "2026-12-04")[2]["rows"], [])

    def test_preserves_an_explicit_no_service_material_in_the_reviewed_edition(self):
        tables = load_weekday_tables(ROOT/"data", "taitung")
        row = tables["6091478527"]["rows"][0]
        self.assertEqual(row, [1, "土坂村", "17:30", [1,3,5], [], [1,2,3,5]])
        self.assertEqual(tables["6091478527"]["checked"], "2026-12-03")
