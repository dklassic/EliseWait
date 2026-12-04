"""Read the Taichung and Changhua household directories, including their local handoffs."""
from dataclasses import dataclass, field
from hashlib import sha256
from html import unescape
from html.parser import HTMLParser
import json
import re
from urllib.parse import quote, urljoin, urlsplit
import unicodedata

from weekly_io import ROOT, download

DATA = ROOT / "data/municipal-items"
TAICHUNG = "https://recycle.epb.taichung.gov.tw/recying/resource.asp"
CHANGHUA = "https://www.chepb.gov.tw/Custom/z6Recycle.aspx"
TOWNS = """彰化市 鹿港鎮 和美鎮 線西鄉 伸港鄉 福興鄉 秀水鄉 花壇鄉 芬園鄉
員林市 溪湖鎮 田中鎮 大村鄉 埔鹽鄉 埔心鄉 永靖鄉 社頭鄉 二水鄉
北斗鎮 二林鎮 田尾鄉 埤頭鄉 芳苑鄉 大城鄉 竹塘鄉 溪州鄉""".split()
TOWN_PATTERN = "|".join(TOWNS)
OTHER_TOWNS = r"(?:其餘(?:鄉鎮市|地區)|餘者)"
CHANGHUA_CLASSES = {"一般垃圾": "general", "資源回收": "recycling", "生廚餘": "food",
                    "熟廚餘": "food", "依各鄉鎮市排出規定排出": "other"}


def norm(text):
    return " ".join(text.split())


def stable_key(name):
    normalized = unicodedata.normalize("NFKC", name)
    return sha256("".join(normalized.split()).encode()).hexdigest()[:16]


@dataclass
class Cell:
    label: str
    parts: list = field(default_factory=list)
    photos: list = field(default_factory=list)
    links: list = field(default_factory=list)

    @property
    def text(self):
        return norm("".join(self.parts))


class Tables(HTMLParser):
    """Both publishers serve plain HTML tables. Taichung nests them in layout tables."""
    def __init__(self):
        super().__init__()
        self.rows = []
        self.open_rows = []
        self.cell = None
        self.anchor = None
        self.pages = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "tr":
            self.open_rows.append([])
            self.cell = None
        elif tag in ("td", "th") and self.open_rows:
            self.cell = Cell(attrs.get("data-th"))
            self.open_rows[-1].append(self.cell)
        elif tag == "a":
            href = attrs.get("href") or ""
            page = re.fullmatch(r"\?(?:page|pagen)=(\d+)", href, flags=re.I)
            if page:
                self.pages.add(int(page[1]))
            if self.cell:
                self.anchor = (href, len(self.cell.parts))
        elif self.cell:
            if tag in ("br", "div", "p", "li"):
                self.cell.parts.append(" ")
            elif tag == "img" and attrs.get("src"):
                self.cell.photos.append(attrs["src"])

    def handle_endtag(self, tag):
        if tag == "tr" and self.open_rows:
            self.rows.append(self.open_rows.pop())
            self.cell = None
            self.anchor = None
        elif tag in ("td", "th"):
            self.cell = None
            self.anchor = None
        elif self.cell and tag == "a" and self.anchor:
            href, start = self.anchor
            self.cell.links.append((norm("".join(self.cell.parts[start:])), href))
            self.anchor = None
        elif self.cell and tag in ("div", "p", "li"):
            self.cell.parts.append(" ")

    def handle_data(self, data):
        if self.cell:
            self.cell.parts.append(data)


def absolute_url(base, href):
    url = urljoin(base, href.strip())
    if urlsplit(url).scheme == "https":
        return quote(url, safe=":/?%&=+,;()@!$'[]~*-._#")
    return None


def district_rules(instructions):
    """Select explicit township branches, keeping preparation and alternatives in the full rule.

    Rows with qualifications spanning clauses are left as complete county instructions.
    In particular a 'remaining townships' clause cannot resolve a source count discrepancy.
    """
    if not re.search(TOWN_PATTERN, instructions):
        return []
    if any(t in instructions for t in ("若少量", "若無逆向", "優先搜尋", "若量較大")):
        return []
    clauses = re.split(r"(?<!\d)\d+\.(?!\d)|[，。]\s*(?=" + OTHER_TOWNS + ")", instructions)
    # The cooking-oil row lists two groups with separate destinations in the same sentence.
    clauses = [part for s in clauses for part in re.split(r"(?<=隨車人員)，(?=" + TOWN_PATTERN + ")", s)]
    selected = []
    remaining_clause = None
    shared = []
    used = set()
    for clause in clauses:
        clause = clause.strip(" ，。")
        if re.match(OTHER_TOWNS, clause):
            remaining_clause = clause
            continue
        named = re.findall(TOWN_PATTERN, clause)
        if not named:
            # A bare second truck directive on the electric-blanket row has no
            # named scope. It belongs in the full source, not in the named towns.
            if clause and not re.fullmatch(r"請交[付給]清潔隊(?:資源回收|垃圾)車", clause):
                shared.append(clause)
            continue
        count = re.search(r"等\s*(\d+)\s*鄉鎮市", clause)
        if used.intersection(named) or (count and len(named) != int(count[1])):
            return []
        used.update(named)
        selected.append((named, clause))
    if remaining_clause:
        selected.append(([t for t in TOWNS if t not in used], remaining_clause))
    results = []
    for towns, clause in selected:
        if not towns:
            continue
        text = "。".join([clause, *shared]) + "。"
        rule = {"districts": towns, "instructions": text}
        # Only a single affirmative truck directive qualifies. For example Pitou's
        # showerhead and hose go to two trucks and Changhua City's tungsten bulb has two sizes.
        compact = "".join(clause.split())
        positive = re.findall(r"(?:請交[付給]|交付)給?(?:清潔隊)?(垃圾車熟廚餘|垃圾車|(?:資源)?回收車)", compact)
        if positive and not re.search(r"若|不得|勿|禁止|不收運|不可以|不可交|可自行拆卸", text):
            types = {"垃圾車熟廚餘": "food", "垃圾車": "general", "資源回收車": "recycling", "回收車": "recycling"}
            streams = {types[destination] for destination in positive}
            if len(streams) == 1:
                rule["handoff"] = streams.pop()
        if "蓮蓬頭請交付給清潔隊回收車" in clause and "管線" in clause:
            rule["instructions_en"] = "Give the showerhead to the recycling truck and the hose to the garbage truck."
        elif "乾淨請交付回收車" in clause and "不乾淨請交付垃圾車" in clause:
            rule["instructions_en"] = "Give a clean bottle to the recycling truck and a dirty bottle to the garbage truck."
        elif "燈帽直徑2.6" in clause:
            rule["instructions_en"] = ("The city sends incandescent bulbs with a cap diameter of 2.6 cm or more "
                                       "to recycling and 2.6 cm or less to garbage. Confirm the route for exactly 2.6 cm.")
        results.append(rule)
    return results


def parse_page(city, body, number, reviews, translations, bindings=None):
    is_tc = city == "taichung"
    url = (f"{TAICHUNG}?Page={number}" if is_tc else f"{CHANGHUA}?pagen={number}")
    parser = Tables()
    parser.feed(body.decode("cp950" if is_tc else "utf-8-sig"))
    parser.close()
    header = "是否可回收" if is_tc else "本縣各鄉鎮市排出規定"
    if not any(header in [c.text for c in cells] for cells in parser.rows):
        raise ValueError(f"Missing {city} item table on page {number}")
    records = []
    for cells in parser.rows:
        if not cells:
            continue
        english = None
        if is_tc:
            first = re.match(r"^(\d+)\s*[.]\s*(.+)$", cells[0].text)
            if not first:
                continue
            if len(cells) != 4:
                raise ValueError(f"Invalid Taichung row {first[1]}")
            ordinal = int(first[1])
            label = first[2]
            names = re.fullmatch(r"(.+?)\s*[（(]\s*([A-Za-z].*)[)）]", label)
            name, english = (names[1].strip(), unescape(names[2]).strip()) if names else (label, None)
            photo, category, guidance = cells[1], cells[2].text, cells[3]
            if category not in ("是", "否"):
                raise ValueError(f"Unknown Taichung status on {name}: {category}")
        else:
            if cells[0].label != "項次":
                continue
            fields = {c.label: c for c in cells}
            ordinal = int(fields["項次"].text)
            name, photo = fields["物品名稱"].text, fields["圖片"]
            category, guidance = fields["本局建議項目"].text, fields[header]
            if category not in CHANGHUA_CLASSES:
                raise ValueError(f"Unknown Changhua category on {name}: {category}")
            english = translations.get(name)
        instructions = guidance.text
        if not name or not instructions:
            raise ValueError(f"Incomplete {city} row {ordinal}")
        photos = [absolute_url(url, p) for p in photo.photos]
        if any(not p or urlsplit(p).netloc != urlsplit(url).netloc for p in photos):
            raise ValueError(f"Unexpected photo URL for {name}")
        row = {"key": stable_key(name), "name": name, "source_index": ordinal, "category": category,
               "instructions": instructions, "url": url, "photos": list(dict.fromkeys(photos))}
        if is_tc:
            row["source_label"] = label
        row.update((bindings or {}).get(name, {}))
        if english and "name_en" not in row:
            row["name_en"] = english
        links = []
        for label, href in guidance.links:
            target = absolute_url(url, href) if href and href != "#" else None
            if target and label and not any(link["url"] == target for link in links):
                links.append({"label": label, "url": target})
        if links:
            row["source_links"] = links
        # Review the complete instruction string: after a source edit, suppress the old
        # single-stream or translated advice until the replacement text has been read.
        review = reviews.get(instructions, {})
        row.update(review)
        if is_tc:
            if row.get("handoff") == "food":
                row["classification"] = "food"
            elif category == "是":
                row["classification"] = "recycling"
            else:
                row["classification"] = "general" if row.get("handoff") == "general" else "other"
        else:
            row["classification"] = CHANGHUA_CLASSES[category]
            local = district_rules(instructions)
            if local:
                row["district_rules"] = local
                row.pop("handoff", None)
        records.append((ordinal, row))
    if not records or not parser.pages:
        raise ValueError(f"Incomplete {city} directory or pagination on page {number}")
    return records, parser.pages


def fetch_directory(city, read=download):
    is_tc = city == "taichung"
    source = TAICHUNG if is_tc else CHANGHUA
    hosts = {urlsplit(source).netloc}
    query = "Page" if is_tc else "pagen"
    reviews = json.loads((DATA / f"{city}-guidance.json").read_text())
    translations = {} if is_tc else json.loads((DATA / "changhua-english.json").read_text())
    bindings = json.loads((DATA / f"{city}-bindings.json").read_text())
    rows = []
    seen = set()
    highest_page = 1
    number = 1
    while number <= highest_page:
        body = read(f"{source}?{query}={number}", hosts, 2 << 20)
        records, pages = parse_page(city, body, number, reviews, translations, bindings)
        highest_page = max(highest_page, *pages)
        for ordinal, row in records:
            if ordinal != len(rows) + 1 or row["key"] in seen:
                raise ValueError(f"Duplicate or out-of-sequence {city} item {ordinal}: {row['name']}")
            rows.append(row)
            seen.add(row["key"])
        number += 1
    return rows


def fetch_taichung():
    return fetch_directory("taichung")


def fetch_changhua():
    return fetch_directory("changhua")
