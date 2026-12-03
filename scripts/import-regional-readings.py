"""Print the character keys for item search from two local MOE dictionary downloads."""
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
from collections import defaultdict
from zipfile import ZipFile

TABLE = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
PARAGRAPH = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}p"
# Individual Sixian character queries from the MOE name-reading lookup. These
# fill gaps in compound written names, never the verified whole-word lists.
# Inspect each by appending its character to https://hakkadict.moe.edu.tw/name_search/?name=
SIXIAN_CHARACTER_READINGS = {"瓶": "pin", "鍋": "go", "沐": "mug", "蛋": "tan", "碳": "tan", "傘": "san"}


def sheet_rows(path, name):
    with ZipFile(path) as archive, archive.open("content.xml") as document:
        selected = False
        for event, node in ET.iterparse(document, events=("start", "end")):
            if event == "start" and node.tag == TABLE + "table":
                selected = node.get(TABLE + "name") == name
            if event == "end" and node.tag == TABLE + "table-row":
                if selected:
                    cells = []
                    for cell in node.findall(TABLE + "table-cell"):
                        text = " ".join("".join(p.itertext()) for p in cell.findall(PARAGRAPH))
                        repeat = int(cell.get(TABLE + "number-columns-repeated", "1"))
                        cells.extend([text] * min(8, repeat))
                    yield cells
                node.clear()


def key(sound):
    sound = unicodedata.normalize("NFD", sound.strip().lower())
    sound = sound.replace("o\u0358", "oo").replace("ⁿ", "nn")
    sound = "".join(c for c in sound if not unicodedata.combining(c))
    match = re.fullmatch(r"([a-z]+)[0-9]*", sound)
    return match[1] if match else None


def han(word):
    return len(word) == 1 and unicodedata.name(word, "").startswith("CJK UNIFIED IDEOGRAPH-")


def characters(taiwanese, hakka):
    result = defaultdict(lambda: (set(), set()))
    for row in sheet_rows(taiwanese, "漢字羅馬字對應"):
        if len(row) >= 3 and han(row[0]) and (
            "詞目" in row[2] or (row[0] in {"皿", "烤"} and "名" in row[2])
        ):
            if sound := key(row[1]):
                result[row[0]][0].add(sound)
    for row in sheet_rows(hakka, "Exported data"):
        if len(row) <= 4:
            continue
        word = row[1].strip()
        if not word or not all(han(char) for char in word):
            continue
        # Accept an alignment only when there is one complete syllable per Han
        # character. Ignore free-text notes and optional forms in parentheses.
        main = row[4].strip().removeprefix("特").split("　")[0]
        sounds = [key(sound) for sound in main.split()]
        if len(sounds) == len(word) and all(sounds):
            for char, sound in zip(word, sounds):
                result[char][1].add(sound)
    for char, sound in SIXIAN_CHARACTER_READINGS.items():
        result[char][1].add(sound)
    for word, readings in sorted(result.items()):
        print(word, *(" ".join(sorted(group)) or "-" for group in readings), sep="\t")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: import-regional-readings.py kautian.ods Sixian.ods")
    characters(*sys.argv[1:])
