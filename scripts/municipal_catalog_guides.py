"""Scoped municipal material guides, publisher feeds and document change checks."""
import json
import re
import tomllib
import ssl
from urllib.error import HTTPError
from hashlib import sha256
from urllib.parse import urljoin, urlsplit

from lxml import html

from weekly_io import ROOT, download

DATA = ROOT / "data"
SOURCES = DATA / "municipal-guide-sources"
YILAN = "https://opendata.ilepb.gov.tw/ILEPB04001?media=file"
KAOHSIUNG = "https://recycle.ksepb.kcg.gov.tw/StaticPage/table"
PINGTUNG = "https://recycledpt.com/index.php/about-recycle"
KINMEN = "https://kepb.kinmen.gov.tw/cp.aspx?n=72B1C2142CAF66CB"
ZH = "zh-Hant-TW"


def normalized(text):
    return " ".join(text.split())


def document(raw):
    root = html.fromstring(raw.decode("utf-8-sig"))
    for child in root.xpath("//style|//script|//noscript"):
        child.drop_tree()
    return root


def content(node):
    return normalized(" ".join(node.itertext()))


def key(prefix, name):
    return prefix + "-" + sha256(name.encode()).hexdigest()[:16]


def publisher(url):
    return download(url, {urlsplit(url).hostname})


def record(code, name, category, instructions, url, *, classification="other", **extra):
    return {"key": code, "name": name, "category": category, "instructions": instructions,
            "url": url, "classification": classification, "photos": [], **extra}


def example_names(text):
    # Offset qualifiers remain in the instructions. Index plain noun phrases only,
    # without pulling in words from preparation/handling sentences.
    tokens = re.split(r"[、，。；：:;]|[0-9]+[.．]", text)
    aliases = []
    for token in tokens:
        token = re.sub(r"^(?:包含|包括|例如|如)|等$", "", token.strip(" ：。()（） \n"))
        if (1 < len(token) <= 16 and not re.search(r"[()（）【】]|請|應|必須|回收|屬於|交由|拆卸|包裝後|以上|以下|內含|不含|不可|注意|不論|約定|說明|可分", token)):
            aliases.append(token)
    return list(dict.fromkeys(aliases))


def parse_yilan(raw):
    rows = []
    for item in json.loads(raw):
        number, group, status, examples, guidance = (
            normalized(item[k]) for k in ("序號", "粗分類", "分類方式", "細分類", "原則處理"))
        if not number.isdigit() or not all((group, status, examples)):
            raise ValueError("Incomplete Yilan feed row")
        excluded = status.startswith("不可")
        mixed = "不可回收項目" in examples
        classification = "other" if excluded or mixed else "recycling"
        note = f"{status}：{examples}"
        if guidance and guidance != "無":
            note += "\n" + guidance
        # Keep the category prefix on material groups. A negative recycling row
        # may name a dealer or a separate treatment route, even when no truck takes it.
        aliases = []
        if len(examples) <= 300 and not mixed:
            aliases = [s for s in re.split(r"、(?![^（(）)]*[）)])", examples.rstrip("。"))
                       if 1 < len(s) <= 22 and not any(c in s for c in "：:，。")]
        if group == "小家電" and excluded and "電話" in examples:
            aliases += ["家用電話"]
        extra = {}
        if excluded and "滅火器" in examples and "打洞" in guidance:
            # The old feed's puncturing instruction conflicts with later official safety guidance.
            # Retain the publisher wording for change detection, never as a resident instruction.
            extra["publisher_handling"] = guidance
            note = f"{status}：{examples}\n鋼瓶與滅火器勿自行打洞。瓦斯鋼瓶請洽瓦斯行或合格檢驗場，滅火器優先交回販賣業者。"
            extra["source_links"] = [
                {"url": "https://www.ilepb.gov.tw/PubNews/PubNewsContent.aspx?id=3392", "label": "宜蘭縣環保局高壓容器安全指引"},
                {"url": "https://hwms.moenv.gov.tw/dispPageBox/pubweb/pubwebCP.aspx?dbid=4852921145&ddsPageID=RESOURCEANDRESOURCES",
                 "label": "環境部回收百科：鋼瓶與滅火器的交付管道"}]
        if mixed and group == "廚餘":
            # The legacy open-data row names fish bones. The county's newer
            # household food chart explicitly sends bones to the garbage truck.
            chart = next(c for c in tomllib.loads((DATA / "sorting-guides/yilan.toml").read_text())["choice"]
                         if c["id"] == "food-excluded")
            note = "目前縣府家戶廚餘分類指引將骨頭列為一般垃圾，交垃圾車。以下為開放資料原表，涉及骨頭時請依家戶指引。\n" + note
            extra["source_links"] = [{"label": "宜蘭縣家戶廚餘分類指引", "url": chart["source_url"]}]
        if not excluded and not mixed and re.search("交(?:由)?(?:資源)?回收車", guidance):
            extra["handoff"] = "recycling"
        rows.append(record("feed-" + number, group + "（" + status + "）", group, note, YILAN,
                           classification=classification, aliases=list(dict.fromkeys(aliases)), **extra))
    if not rows or len({r["key"] for r in rows}) != len(rows):
        raise ValueError("Missing or duplicated Yilan serial numbers")
    return rows


def parse_kaohsiung(raw):
    doc = document(raw)
    rows = []
    for title in doc.xpath("//*[contains(@class,'kf-det-title')]"):
        name = content(title)
        section = title.xpath("following-sibling::*[contains(@class,'row')][1]")
        if not section:
            raise ValueError("Missing Kaohsiung material guide for " + name)
        lines = [content(x) for x in section[0].xpath(".//*[contains(@class,'kf-image-text')]//li")]
        if not lines:
            raise ValueError("Missing Kaohsiung material instructions for " + name)
        photos = [urljoin(KAOHSIUNG, s) for s in section[0].xpath(".//img/@src")]
        rows.append(record(key("material", name), name, "資源回收分類表", "\n".join(lines), KAOHSIUNG,
                           illustrated=bool(photos),
                           aliases=example_names("。".join(s for s in lines if "回收要領" not in s))))
    if not rows:
        raise ValueError("Kaohsiung guide has no material groups")
    return rows


def parse_pingtung(raw):
    rows = []
    group = None
    for tr in document(raw).xpath("//article//table//tr"):
        cells = [content(td) for td in tr.xpath("./td|./th")]
        if cells[:2] == ["類別", "回收"]:
            continue
        if len(cells) == 4:
            group, *cells = cells
        if not group or len(cells) != 3 or cells[0] not in ("可", "不可"):
            raise ValueError("Unrecognized Pingtung recycling table layout")
        outcome, examples, guidance = cells
        name = group + "（" + outcome + "回收）"
        note = f"{outcome}回收：{examples}"
        if guidance:
            note += "\n" + guidance
        classification = "recycling" if outcome == "可" else "other"
        rows.append(record(key("table", name), name, group, note, PINGTUNG, classification=classification, aliases=example_names(examples)))
    if not rows:
        raise ValueError("Missing Pingtung table")
    return rows


def parse_kinmen(raw):
    rows = []
    group = ""
    lines = []
    for p in document(raw).xpath("//*[contains(@class,'user-edit')]//p"):
        line = content(p)
        if re.match(r"^[一二]、", line):
            group = line.split("、", 1)[1]
            continue
        match = re.match(r"^(\d+)\.\s*(.+)$", line)
        if match:
            if not group:
                raise ValueError("Kinmen group has no section")
            lines = []
            name = match[2]
            rows.append(record(key("guide", group + "-" + name), name, group, "", KINMEN))
        elif rows:
            if line:
                lines.append(line)
            if p.xpath(".//img/@src"):
                rows[-1]["illustrated"] = True
            rows[-1]["instructions"] = "\n".join(lines)
    for row in rows:
        if not row["instructions"]:
            row["instructions"] = "金門縣環保局將此物品列入「" + row["category"] + "」。"
        row["aliases"] = example_names("。".join(l for l in row["instructions"].splitlines()
                                                 if l.startswith(("可回收", "不可回收"))))
    if not rows:
        raise ValueError("Missing Kinmen material groups")
    return rows


def reviewed_rows(area):
    """Reuse only names that the reviewed guide identifies in its cited source."""
    choices = tomllib.loads((DATA / "sorting-guides" / (area + ".toml")).read_text())["choice"]
    rows = []
    shared = json.loads((DATA / "shared-item-identities.json").read_text())["items"]
    for choice in choices:
        # A condition or handoff can name existing items without defining a new
        # searchable group (for example, an aerosol can that is still full).
        if not choice.get("catalog_group", True) or not choice.get("listed_items") or not choice.get("guidance"):
            continue
        label = choice["label"]
        note = choice["guidance"]
        name = label[ZH]
        name_en = label["en"]
        condition = choice.get("condition_names", {})
        if condition:
            name += "（" + condition[ZH] + "）"
            name_en += " (" + condition["en"] + ")"
        extra = {"name_en": name_en, "instructions_en": note["en"]}
        district = choice.get("district") or choice.get("action_district")
        if district:
            extra["district"] = district
        aliases = []
        for item in choice["listed_items"]:
            entry = shared.get(item)
            if entry is None:
                entry = tomllib.loads((DATA / "items" / (item + ".toml")).read_text())
            elif all(label[lang] in [entry["names"][lang], *entry["aliases"][lang]] for lang in (ZH, "en")):
                # A merged whole-heading identity points back to this row.
                # Only its physical examples belong in the row’s alias list.
                continue
            aliases.extend((entry["names"][ZH], entry["names"]["en"]))
        # The shared authored item bindings already preserve conditional service
        # actions. These supplemental name groups only expose the source prose.
        rows.append(record("reviewed-" + choice["id"], name, label[ZH], note[ZH],
                           choice["source_url"],
                           aliases=list(dict.fromkeys(aliases)), **extra))
    return rows


def catalog(area, live=None):
    settings = json.loads((SOURCES / "guides.json").read_text())[area]
    records = (live or []) + settings.get("examples", []) + reviewed_rows(area)
    keys = [r["key"] for r in records]
    if not keys or len(set(keys)) != len(keys):
        raise ValueError("Missing or duplicate records for " + area)
    return {"area": area, **{k: v for k, v in settings.items() if k != "examples"}, "records": records}


def fetch_yilan():
    return catalog("yilan", parse_yilan(publisher(YILAN)))


def fetch_kaohsiung():
    return catalog("kaohsiung", parse_kaohsiung(publisher(KAOHSIUNG)))


def fetch_pingtung():
    return catalog("pingtung", parse_pingtung(publisher(PINGTUNG)))


def fetch_kinmen():
    return catalog("kinmen", parse_kinmen(publisher(KINMEN)))


def read_guide(url, hosts):
    if urlsplit(url).hostname == "www.hccepb.gov.tw":
        # The bureau serves its YE2 leaf alongside a mismatched old E7 chain.
        # Supply the missing YE2 and cross-signed YE intermediates published at
        # https://letsencrypt.org/certificates/. Require a system-trusted root.
        context = ssl.create_default_context()
        context.verify_flags &= ~ssl.VERIFY_X509_PARTIAL_CHAIN
        context.load_verify_locations(cafile=str(SOURCES / "hccepb-intermediates.pem"))
        return download(url, hosts, ssl_context=context)
    if urlsplit(url).hostname == "nextws.cyhg.gov.tw":
        # This server offers ECDHE but may negotiate an obsolete DHE group first.
        context = ssl.create_default_context()
        context.set_ciphers("DEFAULT:!DHE")
        return download(url, hosts, ssl_context=context)
    return download(url, hosts)


def watch_source(entry, reader=read_guide):
    """Fingerprint selected article text and validate the current linked document bytes."""
    if entry["kind"] == "external":
        raise ValueError(entry["reason"])
    url = entry["url"]
    hosts = {urlsplit(url).hostname, *entry.get("attachment_hosts", [])}
    raw = reader(url, hosts)
    attachments = []
    if entry["kind"] == "pdf":
        if not raw.startswith(b"%PDF-"):
            raise ValueError("Publisher did not return the guide PDF")
        payload = raw
    elif entry["kind"] == "html":
        root = document(raw)
        sections = root.xpath(entry["xpath"])
        if not sections:
            raise ValueError("Official guide section is missing")
        labels = [content(n) for n in sections]
        urls = set()
        if "attachments_xpath" in entry:
            urls = {urljoin(url, s) for s in root.xpath(entry["attachments_xpath"])}
            if not urls:
                raise ValueError("Official guide documents are missing")
        for target in sorted(urls):
            if entry.get("document_resolver") == "hsinchu-file":
                wrapper = reader(target, hosts).decode("utf-8-sig")
                matched = re.search(r"""window\.open\(['"](/service/file/FileDownload/[^'"]+)['"]\)""", wrapper)
                if not matched:
                    raise ValueError("Hsinchu file download link disappeared")
                target = urljoin(url, matched[1])
            known = entry.get("unavailable_alternatives", {}).get(target)
            try:
                body = reader(target, hosts)
            except HTTPError as err:
                if known != "404" or err.code != 404:
                    raise
                err.close()
                attachments.append({"url": target, "status": "404"})
                continue
            if not body.startswith((b"%PDF-", b"PK\x03\x04", b"\xff\xd8\xff", b"\x89PNG", b"GIF8", b"RIFF")):
                if known == "html" and b"<html" in body[:512].lower():
                    attachments.append({"url": target, "status": "html"})
                    continue
                raise ValueError("Unexpected guide document bytes from " + target)
            attachments.append({"url": target, "sha256": sha256(body).hexdigest()})
        if not any(labels) and not attachments:
            raise ValueError("Empty official guide")
        payload = json.dumps([labels, attachments], ensure_ascii=False, separators=(",", ":")).encode()
    else:
        raise ValueError("Unsupported guide source type")
    return {"sha256": sha256(payload).hexdigest(), "attachments": attachments}
