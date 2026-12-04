"""Coverage for the official district/house crosswalk and Miaoli edition rollover."""
import csv
from datetime import date
import io
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import weekly_reference
from western_house_numbers import matching_houses, printed_house


class CountyRegister(unittest.TestCase):
    def test_only_a_complete_single_house_survives(self):
        self.assertEqual(printed_house("pingtung", "高樹鄉", "司馬村和平路14之4號前"), ("司馬村和平路14之4號", "in_front"))
        self.assertEqual(printed_house("miaoli", "竹南鎮", "維新路１１６號旁"), ("維新路116號", "beside"))
        self.assertEqual(printed_house("pingtung", "南州鄉", "屏東縣南州鄉人和路177號"), ("人和路177號", None))
        for value in ("新平街49號路口", "永信街2號~28號", "人和路68-70號", "西勢村光明路 161 巷前 29 號前", "南平路44號(健生藥局對面)"):
            self.assertIsNone(printed_house("pingtung", "南州鄉", value))

    def test_town_village_and_duplicate_houses(self):
        rows = io.StringIO()
        writer = csv.writer(rows)
        writer.writerow(["省市縣市代碼", "鄉鎮市區代碼", "村里", "鄰", "街、路段", "地區", "巷", "弄", "號", "橫座標", "縱座標"])
        for town, village, x in [("1001301", "一心里", "197627"), ("1001301", "一心里", "197644"), ("1001302", "四春里", "197650")]:
            writer.writerow(["10013", town, village, "1", "台糖一街", "", "５巷", "", "２號", x, "2507084"])
        rows.seek(0)
        keys = {("屏東市", "台糖一街5巷2號"), ("潮州鎮", "四春里台糖一街5巷2號"), ("屏東市", "四春里台糖一街5巷2號")}
        matches = matching_houses("pingtung", rows, keys)
        self.assertEqual(len(matches["屏東市", "台糖一街5巷2號"]), 2)
        self.assertEqual(len(matches["潮州鎮", "四春里台糖一街5巷2號"]), 1)
        self.assertFalse(matches["屏東市", "四春里台糖一街5巷2號"])

    def test_miaoli_detects_a_successor_identifier(self):
        current = {"edition": "2026-06-30", "catalog": "https://data.gov.tw/dataset/178083"}
        with patch.object(weekly_reference, "download", side_effect=AssertionError("unneeded full directory")):
            self.assertEqual(weekly_reference.latest_miaoli_dataset(current, date(2026, 12, 4)), 178083)
        sample = "資料集名稱,資料集識別碼\n苗栗縣迄115年6月30日門牌點位維護系統門牌座標資料,178083\n苗栗縣迄115年12月31日門牌點位維護系統門牌座標資料,999999\n"
        with patch.object(weekly_reference, "download", return_value=sample.encode()):
            self.assertEqual(weekly_reference.latest_miaoli_dataset(current, date(2027, 1, 20)), 999999)
