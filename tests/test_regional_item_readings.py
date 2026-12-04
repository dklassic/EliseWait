import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from regional_item_readings import apply_regional_readings


class RegionalItemReadingsTests(unittest.TestCase):
    def test_merged_sources_extend_a_headword_once_on_the_canonical_item(self):
        item = {"id": "film", "taiwanese": {"底片": ["té-phìnn"]}}
        with TemporaryDirectory() as tmp:
            data = Path(tmp)
            (data / "search").mkdir()
            (data / "search/item-readings.toml").write_text("""
[old-film]
taiwanese = [{ word = "底片", readings = ["té-phìnn", "tué-phìnn"], source = "https://sutian.moe.edu.tw/zh-hant/su/3825/" }]
[film]
taiwanese = [{ word = "軟片", readings = ["nńg-phìnn"], source = "https://chhoe.taigi.info/TaihoaSoanntengSutian/54540" }]
""", encoding="utf-8")
            apply_regional_readings(data, [item], {"old-film": "film"})
            self.assertEqual(item["taiwanese"], {"底片": ["té-phìnn", "tué-phìnn"], "軟片": ["nńg-phìnn"]})
            with self.assertRaisesRegex(ValueError, "Unknown regional-reading item old-film"):
                apply_regional_readings(data, [item], {})
