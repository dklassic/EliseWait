"""Offline Ministry diagram import and resident-scope regressions."""
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import ministry_stop_cards as cards
stage = import_module("import-route-diagrams")


def entry(dbid="111", code="A10001", label="溪畔"):
    return ["中山區", "定點清運", code, label, dbid]


def diagram(record, stops, method=None):
    district, mode, code, label, dbid = record
    metadata = {"縣市別":"臺北市", "鄉鎮市區":district, "清運路線序號":code, "清運路線名稱":label,
                "清運方式":method or mode}
    fields = "".join(f"<dt>{k}</dt><dd>{v}</dd>" for k, v in metadata.items())
    items = "".join(f'<li><span class="num">{seq}</span><span class="time">{time}</span>'
                    f'<a class="btn-mfp" href="{cards.CARD}?dbid={card}">{addr}</a></li>'
                    for seq,addr,time,card in stops)
    return (f'<a href="{cards.ROUTE}?ddsPageID=LINEPIC&amp;dbid={dbid}">圖</a>'
            f'<dl>{fields}</dl><ul class="routeMenu">{items}</ul>').encode()


class MinistryDiagramTests(unittest.TestCase):
    def test_decimal_sequences_duplicates_empty_and_nonresident_sites(self):
        r = entry()
        good = (1,"市立國小校門外溪路6號","8:04","100")
        opaque = (4,"市民廣場","電話洽詢","103")
        rows = [good, good, (2,"回車庫","10:00","101"),(3,"定點回收站2","10:01","102"), opaque,
                (5,"焚化廠對面環保路口","11:00","104")]
        match = cards.reviewed(diagram(r,rows,method="沿線清運"),"臺北市",r)
        self.assertEqual(match["stops"],[[1,good[1],"08:04","100"],[4,opaque[1],"","103"],[5,rows[-1][1],"11:00","104"]])
        self.assertEqual(match["diagram_method"],"沿線清運")
        for conflict in [(1,"另一處","08:04","100"),(5,"另一處","08:05","100")]:
            result = cards.reviewed(diagram(r,[good,conflict]),"臺北市",r)
            self.assertEqual((result["stops"],result["unavailable"]),([], "ambiguous_stop_identity"))
        self.assertEqual(cards.reviewed(diagram(r,[]),"臺北市",r)["unavailable"],"no_published_stops")
        self.assertEqual(cards.reviewed(diagram(r,[(1,"垃圾場","18:00","100")]),"臺北市",r)["unavailable"],"no_resident_stops")
        restricted = entry(label="事業廢棄物專車")
        self.assertEqual(cards.reviewed(diagram(restricted,[good]),"臺北市",restricted)["unavailable"],"restricted_service")
        self.assertTrue(cards.resident_stop("X88720001",51,"未曾收錄的中山路10號"))
        self.assertFalse(cards.resident_stop("P65120013",24,"北港路99號"))
        self.assertFalse(cards.resident_stop("E84920003",7,"民權國小"))
        self.assertTrue(cards.resident_stop("E84920003",7,"民權國小對面路口"))
        with self.assertRaisesRegex(ValueError,"Directory and route diagram differ"):
            cards.reviewed(diagram(entry(dbid="222"),[good]),"臺北市",r)

    def test_whole_xinyi_itineraries_and_qidu_institutional_bins_stay_out_of_both_stop_indexes(self):
        directories = json.loads((ROOT / 'data/collection-route-directory.json').read_text())['areas']
        def routes(kind, area):
            return json.loads((ROOT / 'data' / kind / (area + '.json')).read_text())['routes']
        nantou = routes('collection-route-diagrams', 'nantou')
        for dbid in ('6351463899', '6231463906', '6111463918', '6091463920'):
            self.assertEqual(nantou[dbid]['unavailable'], 'no_resident_stops')
            self.assertEqual(nantou[dbid]['stops'], [])
        xinyi = next(row for row in directories['nantou'] if row[4] == '6351463899')
        self.assertEqual(cards.table_stops(xinyi, routes('collection-route-weekdays', 'nantou')[xinyi[4]]), [])
        local = json.loads((ROOT / 'data/snapshots/nantou-reviewed-stop-schedule.json').read_text())
        self.assertFalse(any(r['route_id'] == xinyi[2] for r in local['records']))
        self.assertTrue(cards.resident_stop(xinyi[2], 6, '信義路88號'))

        qidu = next(row for row in directories['keelung'] if row[4] == '6611441469')
        public = routes('collection-route-diagrams', 'keelung')[qidu[4]]['stops']
        table = cards.table_stops(qidu, routes('collection-route-weekdays', 'keelung')[qidu[4]])
        self.assertEqual([s[:3] for s in table], [s[:3] for s in public])
        self.assertEqual([s[0] for s in public], [1, *range(6, 31)])
        self.assertTrue(cards.resident_stop(qidu[2], 2, '七堵國小正門對面人行道'))

    def test_lugu_timetables_omit_depot_returns_and_keep_published_pickup_numbers(self):
        depot = "中正路一段236巷3號"
        for code, mid, last in [("M55820001", 230, 297), ("M55820002", 123, 295), ("M55820003", 209, 299)]:
            with self.subTest(route=code):
                entry = ["鹿谷鄉", "沿線清運(不落地)", code, "路線", "111"]
                rows = [[mid, depot + "回清潔隊", "15:56"], [mid + 2, depot, "16:34"],
                        [last - 1, "清潔隊對面路口", "19:46"], [last, depot + "回清潔隊結束清運", "19:47"]]
                table = {"district": entry[0], "code": code, "label": entry[3], "rows": rows}
                self.assertEqual([stop[:3] for stop in cards.table_stops(entry, table)], [rows[1], rows[2]])
                self.assertEqual(len(table["rows"]), 4)
        self.assertTrue(cards.resident_stop("T94720004", 29, "清溪路口 完成回清潔隊,"))
        self.assertTrue(cards.resident_stop("Q61320004", 23, "結束清運進焚化爐 每週一及週四支援東線-縣府行政區域定點清運(祥和國小北側大門)"))

    def test_self_linked_blank_ministry_record_differs_from_an_identified_empty_route(self):
        r = entry()
        fields = ("縣市別", "鄉鎮市區", "清運路線序號", "清運路線名稱", "清運方式", "清運車輛車號")
        def blank(dbid="111", metadata=fields, items=""):
            return (f'<a href="{cards.ROUTE}?ddsPageID=LINEPIC&amp;dbid={dbid}">路線圖</a>' +
                    '<dl>' + ''.join(f'<dt>{f}</dt><dd></dd>' for f in metadata) + '</dl>' +
                    f'<ul class="routeMenu">{items}</ul>').encode()
        self.assertEqual(cards.reviewed(blank(), "臺北市", r)["unavailable"], "empty_publisher_record")
        self.assertEqual(cards.reviewed(diagram(r, []), "臺北市", r)["unavailable"], "no_published_stops")
        for page in (blank(dbid="222"), blank(metadata=fields[:-1]), blank(items="<li>停靠點</li>"),
                     blank().replace(b'routeMenu', b'other'), b'<html>Maintenance</html>'):
            with self.assertRaises(ValueError):
                cards.reviewed(page, "臺北市", r)

    def test_conflicting_day_and_night_route_names_withhold_stop_times(self):
        night = entry(label="第五清運區(夜間)")
        day = entry(label="第五清運區(日間)")
        result = cards.reviewed(diagram(day,[(1,"新民診所","06:35","100")]), "臺北市", night)
        self.assertEqual(result["unavailable"], "conflicting_route_name")
        self.assertEqual(result["diagram_label"], day[3])
        self.assertEqual(result["stops"], [])
        result["checked"] = "2026-12-04"
        record = [*night, ["local-route"]]
        cards.attach_cards({"name_zh":"臺北市"}, [record], [], {night[4]:result})
        self.assertEqual(record[5:], [None, [], "2026-12-04", "conflicting_route_name"])

    def test_repeated_numbers_preserve_distinct_cards_and_only_exact_unique_crosswalks(self):
        source = entry()
        public = [[1,"興華一路243號對面","07:00","7652655465"], [1,"潭興路二段332巷30弄2-1號","07:00","7752655158"],
                  [3,"中山路108號","07:30","103"], [3,"中山路108號","07:30","104"], [4,"溪口","08:12","105"]]
        release = cards.reviewed(diagram(source,public+[public[1]]),"臺北市",source)
        self.assertEqual((release["stops"], release["repeated_numbers"]), (public, [1,3]))
        blocked = entry(code="II20024")
        self.assertEqual(cards.reviewed(diagram(blocked,public),"臺北市",blocked)["unavailable"], "ambiguous_stop_identity")
        release["checked"] = "2026-12-04"
        url = cards.ROUTE+"?ddsPageID=LINEINFO&dbid=111"
        def visit(stop, key, time=None):
            return dict(id=key, sequence=stop[0], addr=stop[1], time=time or stop[2], source_url=url)
        locals_ = [visit(public[0], "first", time="09:00"), visit(public[1], "second"),
                   visit(public[2], "shared"), visit(public[4], "unknown-source") | {"source_url":None, "route":source[3], "district":source[0]}]
        area = {"name_zh":"臺北市"}
        cards.attach_cards(area,[source],locals_,{"111":release})
        self.assertEqual(source[7:],["2026-12-04", None, None, [1,3]])
        self.assertEqual([s[4].get("local") if len(s)>4 else None for s in source[6]], [None,"second",None,None,None])
        self.assertEqual(area["ministry_stop_card_ids"], {"second":"7752655158"})
        from ministry_route_weekdays import attach_weekdays
        table = dict(district=source[0], code=source[2], label=source[3], checked="2026-12-04",
                     rows=[s[:3]+[[1],[],[]] for s in (public[0],public[2])])
        self.assertEqual(attach_weekdays([source],{"111":table}),1)
        self.assertEqual(source[6][0][4]["material_days"]["days"]["general"],[1])
        self.assertEqual(len(source[6][2]),4)
        self.assertEqual(len(source[6][3]),4)

    def test_staging_resume_receipts_dates_and_native_detail_precedence(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            data, raw = root/"data", root/"html"
            data.mkdir(); raw.mkdir()
            shards = data/"collection-route-diagrams"
            a, b = entry(), entry("222","A10002","其他路線")
            directory = {"areas":{"taipei":[a,b]}}
            (data/"collection-route-directory.json").write_text(json.dumps(directory))
            (data/"areas.toml").write_text('[[area]]\nid="taipei"\nname_zh="臺北市"')
            one, two = [1,"溪路6號","08:04","100"], [2,"市民廣場","09:05","200"]
            old = cards.reviewed(diagram(a,[one,two]),"臺北市",a)
            detail = {"sha256":"1"*64,"materials":{"general":{"days":[1,5],"time":"08:04"}}}
            old["details"] = {s[3]:dict(detail) for s in [one,two]}
            (data/"collection-route-stop-cards.json").write_text(json.dumps({"reviewed":"2026-12-04","routes":{"111":old}}))
            blob = diagram(a,[one, [2,"市民廣場別處","09:05","200"]])
            (raw/"111.html").write_bytes(blob)
            records = [{"id":"111","saved":True,"bytes":len(blob),"sha256":sha256(blob).hexdigest(),"received":"2026-12-04T16:02:14Z"}]
            manifest = root/"receipts";manifest.write_text("\n".join(map(json.dumps,records))+"\n")
            receipts = stage.read_receipts(manifest)
            result = stage.stage(raw,data,shards,None,None,receipts,False)
            self.assertEqual(result["taipei"]["missing"],["222"])
            first = (shards/"taipei.json").read_bytes()
            with self.assertRaisesRegex(ValueError,"no saved diagram"):
                stage.stage(raw,data,shards,None,None,receipts,True)
            (raw/"111.html").write_bytes(blob+b" ")
            with self.assertRaisesRegex(ValueError,"differs from its receipt"):
                stage.stage(raw,data,shards,None,None,receipts,False)
            self.assertEqual((shards/"taipei.json").read_bytes(),first)
            (raw/"111.html").unlink()
            (raw/"222.html").write_bytes(diagram(b,[]))
            stage.stage(raw,data,shards,"2026-12-06",["taipei"],None,True)
            edition = cards.load_card_edition(data,directory)
            self.assertEqual(set(edition["routes"]),{"111","222"})
            self.assertEqual(set(edition["routes"]["111"]["details"]),{"100"})
            self.assertEqual(edition["routes"]["111"]["details"]["100"]["reviewed"],"2026-12-04")
            town = {"name_zh":"臺北市"}
            changed = {"id":cards.ministry_visit_id("A10001",1,"溪路6號"),"addr":"溪路6號公園口","time":"08:15","sequence":1,
                       "source_url":f"{cards.ROUTE}?ddsPageID=LINEINFO&dbid=111"}
            variant = dict(changed,id=changed["id"]+"-1600", time="16:00")
            cards.attach_cards(town,directory["areas"]["taipei"],[changed,variant],edition["routes"])
            self.assertEqual(a[7],"2026-12-05")
            self.assertEqual(b[6:],[[],"2026-12-06","no_published_stops"])
            info = a[6][0][4]
            self.assertEqual(info["materials_reviewed"],"2026-12-04")
            self.assertTrue(info["prefer_local"])
            self.assertEqual([v["time"] for v in info["variants"]],["08:15","16:00"])
            self.assertEqual(town["ministry_stop_card_ids"],{})


if __name__ == "__main__":
    unittest.main()
