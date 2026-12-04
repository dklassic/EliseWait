"""Read Taipei's paginated directory and Taoyuan's Web Forms recycling dictionary."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from hashlib import sha256
from html import unescape
from html.parser import HTMLParser
from http.client import IncompleteRead
from http.cookiejar import CookieJar
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import HTTPCookieProcessor, Request, build_opener

from weekly_io import checked_url, download, retry_delay

TAIPEI = "https://dep-recycle.gov.taipei/page/recycle/index.aspx"
TAOYUAN = "https://recycle.tyoem.gov.tw/E_Recycling_Dictionary.aspx"
DATA = Path(__file__).resolve().parents[1] / "data/municipal-items"
TY_FORM = "ctl00$ContentPlaceHolder1$"
CHINESE = r"\u3400-\u9fff"


def plain(fragment):
    return " ".join(unescape(re.sub(r"<[^>]+>", " ", fragment)).split())


def match_one(pattern, content):
    match = re.search(pattern, content, re.S | re.I)
    if not match:
        raise ValueError(f"Missing directory element {pattern}")
    return plain(match[1])


def photo_url(base, path):
    return checked_url(urljoin(base, path), {urlsplit(base).hostname})


def unique_rows(rows):
    if not rows or len({r["key"] for r in rows}) != len(rows):
        raise ValueError("Empty municipal directory or duplicate item identifier")
    return rows


@lru_cache(maxsize=None)
def editorial(name):
    return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))


def taipei_label_text(source_class, description):
    if re.fullmatch(r"無(?:,?none)?", source_class):
        # Non-recyclables generally name the item at the start of the disposal instructions.
        return re.split(r"為不可回收|屬不可回收|為一般垃圾|屬一般垃圾|屬於一般垃圾|屬複合材質|為複合材質|"
                        r"屬一般廢棄物|，屬|，為|為廢|，無法|則是一般垃圾|為有害垃圾|若為乾電池式|，請|"
                        r"可交由製造|不可回收，|請用專用|為裝潢廢棄物|\(應打包", description)[0].strip(" ，,：")
    # Some categories have nested material labels, e.g. 廢鐵類iron waste-鐵容器-八寶粥鐵罐.
    label = re.sub(r"Compost-Possible Wastes", "Compostable Wastes", source_class, flags=re.I)
    if re.match(r"^[^(]*-", label) or re.match(r"^(?:廢塑膠|塑膠容器).*?-", label):
        label = label.split("-", 1)[1].lstrip(" -")
    return re.sub(r"^(?:陶瓷(?:\(Ceramic\)| ceramic)?|一般塑膠[^-]*|塑膠容器[^-]*|"
                  r"\(plastic containers\)|(?:鐵容器|鋁容器)(?:\([^()]*\))?)-", "", label, flags=re.I)


def taipei_names(text, edit):
    zh = text.replace("（", "(").replace("）", ")")
    en_terms = []
    # Keep Chinese qualifications such as (鋁鍋) and Latin product terms such as LED or GoPro.
    # English glosses sometimes contain a nested pair of parentheses.
    gloss = re.compile(r"[\(\[]\s*([^()\[\]" + CHINESE + r"]*[A-Za-z][^()\[\]" + CHINESE
                      + r"]*(?:\([^()" + CHINESE + r"]*\)[^()\[\]" + CHINESE + r"]*)*)[\)\]]")
    def remove_gloss(match):
        en_terms.append(match[1].strip())
        return ""
    zh = gloss.sub(remove_gloss, zh)
    zh = re.sub(r"[、,]\s*[、,]?\s*", "、", zh).strip(" 、：")
    name = edit.get("name", zh)
    english = edit.get("name_en", ", ".join(dict.fromkeys(en_terms)))
    if not name:
        raise ValueError(f"No Taipei item name for {text!r}")
    return name, english


def taipei_service(category, status, source_class, method, details):
    food = "廚餘" in source_class.split("-", 1)[0]
    general = category.startswith("一般垃圾")
    if food and general:
        return "other", None  # The city gives both composting and garbage instructions on this row.
    if food:
        return "food", "recycling" if "勿與廚餘" in details and "交回收車" in details else "food"
    if "有害垃圾" in source_class or "逆向回收" in source_class or "事業廢棄物" in source_class or "裝潢廢棄物" in source_class:
        return "other", None
    if "巨大垃圾" in source_class or category.startswith("約定時間回收"):
        classification = "bulky"
    elif general and ("為不可回收物品" in details or status.startswith("不可")):
        classification = "general"
    elif status.startswith("可回收"):
        classification = "recycling"
    else:
        classification = "other"

    # Descriptions double as disposal instructions when the method field is empty.
    # Limit route decisions to disposal language; recycling processes also list destination materials.
    direction = " ".join((method, details if "→" not in details else ""))
    if re.search(r"逆向回收|二手再利用|生產或經銷|販賣業者|裝潢廢棄物|製造輸入業者|事業廢棄物|違規|"
                 r"醫療院所|或交由|若[^。]*大型|倘為體積較大|若體積過大|如[^。]*預約|量較多|量多時|大型電器請|"
                 r"獨立回收|破損者|損壞者|現場人員判定|大量者|若[^。]*較大|倘[^。]*較大|200本以上|"
                 r"裝專用垃圾袋.*回收車|裝專用垃圾袋.*(?:分開|分類)回收|免用專用垃圾袋", direction):
        return classification, None
    booked = bool(re.search(r"約定|預約", direction))
    recycle = bool(re.search(r"(?:資源|清潔隊|交給|交付|交|由)回收車|資收車", direction))
    garbage = "垃圾車" in direction
    if garbage and "交由清潔隊回收車" in category:
        # A recyclable metal flask or clean pizza box has a separate general-waste exception.
        return classification, None
    if sum((booked, recycle, garbage)) > 1:
        return classification, None
    if booked or category.startswith("約定時間回收"):
        return classification, "bulky"
    if garbage:
        return classification, "general"
    if recycle:
        return classification, "recycling"
    if "回收車" in category:
        return classification, "recycling"
    if general and classification == "general":
        return classification, "general"
    return classification, None


def guidance_digest(row):
    fields = [row[field] for field in ("category", "status", "classification", "method", "description", "channels")]
    return sha256(json.dumps(fields, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def taipei_disposal(details, label):
    return details.removeprefix(label).lstrip("，,： ")


def taipei_record(row):
    raw, method, details = row["classification"], row["method"], row["description"]
    label = taipei_label_text(raw, details)
    edit = editorial("taipei-labels").get(label, {})
    name, english = taipei_names(label, edit)
    # No publisher record ID is exposed. A Chinese name gives a stable key across pagination,
    # English gloss corrections and image replacements. Reviewed duplicate names get a suffix.
    key = edit.get("key") or sha256(name.encode()).hexdigest()[:20]
    photo = row["photos"][0].rsplit("/", 1)[-1] if row["photos"] else ""
    duplicate = edit.get("duplicate_ids", {}).get(photo)
    if duplicate:
        key += "-" + duplicate
    category = row["category"]
    classification, handoff = taipei_service(category, row["status"], raw, method, details)
    instructions = []
    disposal = taipei_disposal(details, label)
    backend = ("→" in details or details.startswith("乾式處理技術") or details in {"", name, "修復、拆解再利用"})
    for field in (method, "" if backend else details):
        if field not in ("", "無", "none", "無none") and field not in instructions:
            instructions.append(field)
    if not instructions or method == "無" and all(v in {"養豬", "堆肥"} for v in instructions):
        instructions.insert(0, category)
    result = dict(key=key, name=name, category=category, classification=classification,
                  instructions="\n".join(instructions), source_label=raw, recycling_status=row["status"],
                  method=method, details=details, channels=row["channels"],
                  url=f"{TAIPEI}?page={row['page']}#ctl00_content_holder_Repeater1_ctl{row['index'] - 1:02d}_pic",
                  photos=[photo_url(TAIPEI, path) for path in row["photos"]])
    notes_en = editorial("taipei-guidance")
    english_note = notes_en.get(method, "")
    detail_en = editorial("taipei-disposal").get(disposal) or notes_en.get(details)
    if detail_en and detail_en != english_note:
        english_note = " ".join(filter(None, (english_note, detail_en)))
    if not english_note and backend:
        english_note = {
            "bulky": "Contact the district cleaning team to agree on a collection time.",
            "recycling": "Give the item to the recycling truck crew.",
            "general": "Give the item to the garbage truck crew.",
            "food": "Give the item to the food-waste collection crew.",
        }.get(handoff)
    if edit.get("instructions_en") and edit.get("source_digest") == guidance_digest(row):
        english_note = edit["instructions_en"]
    channels_en = notes_en.get(row["channels"])
    if channels_en:
        result["channels_en"] = channels_en
        if english_note:
            english_note += " The directory also lists " + channels_en + "."
    if english_note:
        result["instructions_en"] = english_note
    service_days = re.search(r"每周\s*([1-7](?:\.[1-7])+)", category)
    if service_days and handoff in {"food", "recycling"}:
        result["days"] = [int(day) for day in service_days[1].split(".")]
    for field in ("condition", "condition_name", "condition_en"):
        if field in edit:
            result[field] = edit[field]
    if row.get("alt"):
        result["photo_alt"] = row["alt"]
    if english:
        result["name_en"] = english
    if handoff:
        result["handoff"] = handoff
    extra = edit.get("aliases", [])
    if extra:
        result["aliases"] = extra
    return result


def parse_taipei_page(content, page):
    total = int(match_one(r"資料總數\s*[:：]\s*([0-9]+)", content))
    last = int(match_one(r'href=["\']?[^<>\s]*[?&]page=(\d+)["\']?[^>]*>最尾頁', content))
    selected = match_one(r"<option selected value=[\"']?(\d+)", content)
    if int(selected) != page:
        raise ValueError(f"Taipei returned page {selected} for {page}")
    blocks = re.split(r'<div class=["\']?racy_sear["\']?>', content)[1:]
    rows = []
    for i, block in enumerate(blocks, 1):
        table, sep, _ = block.partition("</table>")
        if not sep:
            raise ValueError("Incomplete Taipei results table")
        cells = [plain(s) for s in re.findall(r"<td>(.*?)(?=<td|<tr|</tr>|</td>|$)", table, re.S)]
        if len(cells) != 4 or not cells[0]:
            raise ValueError("Missing Taipei classification, method, channels or description")
        photos = [unescape(s) for s in re.findall(r'<img[^>]*?\ssrc=["\']?([^\s>"\']+)', table)]
        rows.append(dict(page=page, index=i,
                         category=match_one(r"<th[^>]*>(.*?)(?=<tr|</th>)", table),
                         status=match_one(r'<div class=["\']?h2["\']?>(.*?)</div>', table),
                         classification=cells[0], method=cells[1], channels=cells[2], description=cells[3],
                         photos=photos, alt=re.findall(r'\salt="([^"]+)"', table)))
    return total, last, rows


def fetch_taipei():
    def fetch(page):
        payload = download(f"{TAIPEI}?page={page}", {urlsplit(TAIPEI).hostname}, 2 << 20)
        return parse_taipei_page(payload.decode("utf-8-sig"), page)
    total, pages, rows = fetch(1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        for count, last, page_rows in pool.map(fetch, range(2, pages + 1)):
            if (count, last) != (total, pages) or not page_rows:
                raise ValueError("Taipei directory changed while paging")
            rows.extend(page_rows)
    if len(rows) != total:
        raise ValueError(f"Taipei returned {len(rows)} of {total} records")
    return unique_rows([taipei_record(row) for row in rows])


class TaoyuanForm(HTMLParser):
    """The publisher gives every category and next-page request its own ASP.NET form state."""

    def __init__(self, page):
        super().__init__()
        self.state = {}
        self.categories = []
        self.feed(page)

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "input" and attrs.get("type") == "hidden" and attrs.get("name", "").startswith("__"):
            self.state[attrs["name"]] = attrs.get("value", "")
        if tag == "a" and "link_box" in attrs.get("class", "").split():
            event = re.search(r"__doPostBack\('([^']+)',\s*''\)", attrs.get("href", ""))
            if not event or not attrs.get("id"):
                raise ValueError("Missing Taoyuan category control")
            self.categories.append((event[1], attrs["id"]))


def taoyuan_service(row):
    note, category = row["instructions"], row["category"]
    recycling = row["truck"] == "是" or bool(re.search(r"(?:循線|資源)回收車|循線資收車", note))
    garbage, booking = "垃圾車" in note, bool(re.search(r"約定|預約", note))
    food = "廚餘回收桶" in note
    merchant = bool(re.search(r"逆向回收|清除處理業者|輪胎行|通知回收商", note))
    if food:
        classification = "food"
    elif category == "巨大垃圾":
        classification = "bulky"
    elif category == "一般垃圾" or garbage and not recycling:
        classification = "general"
    elif recycling or merchant and "回收" in note:
        classification = "recycling"
    else:
        classification = "other"
    options = [stream for yes, stream in ((recycling, "recycling"), (garbage, "general"),
                                          (booking, "bulky"), (food, "food")) if yes]
    if merchant or len(options) != 1 or re.search(r"現場人員判定|清潔隊員或|電池拆除", note):
        return classification, None
    return classification, options[0]


def taoyuan_record(row, category_id):
    classification, handoff = taoyuan_service(row)
    result = dict(key=row["id"], name=row["name"], category=row["category"], instructions=row["instructions"],
                  classification=classification, truck=row["truck"], source_handoff=row["handoff"] or "",
                  url=f"{TAOYUAN}#{category_id}", photos=[photo_url(TAOYUAN, row["photo"])] if row["photo"] else [])
    english_name = editorial("taoyuan-names").get(row["name"])
    if english_name:
        result["name_en"] = english_name
    english_note = editorial("taoyuan-guidance").get(row["instructions"])
    if english_note:
        result["instructions_en"] = english_note
    if handoff:
        result["handoff"] = handoff
    return result


def parse_taoyuan_page(page):
    page_no, pages = map(int, match_one(r'lblPageIndex">([0-9]+/[0-9]+)<', page).split("/"))
    total = int(match_one(r'lblDataCount">([0-9]+)<', page))
    rows = []
    for block in re.split(r'<div class="result_box" id="item_', page)[1:]:
        content = block.partition("</td>")[0]
        handoff = re.search(r'class="car"[^>]*>(.*?)</span>', content, re.S)
        rows.append(dict(id=match_one(r'^(\d+)"', content),
                         name=match_one(r'class="item_name">(.*?)</span>', content),
                         category=match_one(r'class="item_type">(.*?)</span>', content),
                         handoff=plain(handoff[1]) if handoff else None,
                         truck=match_one(r'id="hdn_car" value="([^"]*)"', content),
                         instructions=match_one(r'class="item_content">(.*?)</span>', content),
                         photo=match_one(r'id="hdn_path" value="([^"]*)"', content)))
    return page_no, pages, total, rows


def fetch_taoyuan():
    opener = build_opener(HTTPCookieProcessor(CookieJar()))
    def request(state=None, event=None):
        payload = urlencode({**state, "__EVENTTARGET": event, "__EVENTARGUMENT": ""}).encode() if state else None
        req = Request(TAOYUAN, data=payload, headers={"Referer": TAOYUAN, "User-Agent": "EliseWait-weekly-data/1.0"})
        for attempt in range(2):
            try:
                with opener.open(req, timeout=45) as response:
                    if response.geturl() != TAOYUAN:
                        raise ValueError("Taoyuan dictionary redirected away from the directory")
                    data = response.read((3 << 20) + 1)
                    if len(data) > 3 << 20:
                        raise ValueError("Oversized Taoyuan results page")
                    return data.decode("utf-8-sig")
            except (OSError, IncompleteRead) as exc:
                delay = retry_delay(exc)
                if attempt or delay is None:
                    raise
                if isinstance(exc, HTTPError):
                    exc.close()
                time.sleep(delay)
    first = TaoyuanForm(request())
    if not first.categories or not first.state.get("__VIEWSTATE"):
        raise ValueError("Missing Taoyuan directory controls")
    records = []
    for event, category_id in first.categories:
        page = request(first.state, event)
        index, pages, total, rows = parse_taoyuan_page(page)
        if index != 1:
            raise ValueError("Taoyuan category did not open on its first page")
        for expected in range(2, pages + 1):
            page = request(TaoyuanForm(page).state, TY_FORM + "lkbPageNext")
            index, last, count, current = parse_taoyuan_page(page)
            if (index, last, count) != (expected, pages, total):
                raise ValueError("Taoyuan page or total changed while paging")
            rows.extend(current)
        if len(rows) != total:
            raise ValueError(f"Taoyuan returned {len(rows)} of {total} items for {event}")
        records.extend(taoyuan_record(row, category_id) for row in rows)
    return unique_rows(records)
