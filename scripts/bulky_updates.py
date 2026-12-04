"""Import published municipal bulky-booking fields and join them to the bilingual guide."""
import csv
from datetime import time
import io
import json
import re
import unicodedata

TAIPEI = "https://data.taipei/dataset/detail?id=d47fe546-e26e-4079-9eca-73c2d45a8575"
NEW_TAIPEI = "https://data.ntpc.gov.tw/datasets/58ad9706-2fc0-4dd2-a4d3-181540ef7014"
TAIPEI_CSV = "https://data.taipei/api/frontstage/tpeod/dataset/resource.download?rid=116f6ca8-9be8-4cbf-9b9e-ceec64f52b53"
NEW_TAIPEI_JSON = "https://data.ntpc.gov.tw/api/datasets/58ad9706-2fc0-4dd2-a4d3-181540ef7014/json?size=100"
CONTACT_DIRECTORY = "https://crd-rubbish.epd.ntpc.gov.tw/dispPageBox/Ntpcepd/NtpCp.aspx?ddsPageID=CONTACT"
SOURCES = {
    "taipei": (TAIPEI, TAIPEI_CSV, "臺北市政府環境保護局", "臺北市巨大廢棄物清運"),
    "new-taipei": (NEW_TAIPEI, NEW_TAIPEI_JSON, "新北市政府環境保護局", "新北市巨大廢棄物清運時間流程"),
}


def city_phone(value):
    normalized = unicodedata.normalize("NFKC", value.strip())
    if not re.fullmatch(r"(?:\(02\)|02)[\s-]*\d{4}[\s-]*\d{4}", normalized):
        raise ValueError(f"Unexpected city booking telephone {value!r}")
    return re.sub(r"\D", "", normalized)


def phone_fields(digits):
    return {"target": "tel:+886" + digits[1:], "phone_display": f"{digits[:2]}-{digits[2:6]}-{digits[6:]}"}


def booking_hours(value):
    # The source expresses 12-hour times with Chinese day periods.
    clocks = re.fullmatch(r"(早上|上午|下午|晚上)(\d{1,2}):(\d{2})至(早上|上午|下午|晚上)(\d{1,2}):(\d{2})", value)
    if not clocks:
        raise ValueError(f"Unrecognized booking hours {value!r}")
    result = []
    for period, hours, minutes in (clocks.groups()[:3], clocks.groups()[3:]):
        if not 1 <= int(hours) <= 12:
            raise ValueError(f"Invalid 12-hour time {value!r}")
        hour = int(hours) % 12 + (12 if period in ("下午", "晚上") else 0)
        result.append(time(hour, int(minutes)).strftime("%H:%M"))
    return "–".join(result)


def published_rows(area, content, districts):
    rows = []
    if area == "taipei":
        try:
            decoded = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            decoded = content.decode("cp950")
        seen = set()
        for row in csv.DictReader(io.StringIO(decoded)):
            district, team, villages, hours = (row[k].strip() for k in ("行政區", "分隊", "各分隊收運轄區里", "預約時間"))
            if not team or not villages or (district, team) in seen:
                raise ValueError(f"Missing or duplicate team or coverage in {district}/{team}")
            seen.add((district, team))
            rows.append({"district": district, "team": team, "villages": villages, "phone": city_phone(row["市話"]),
                         "hours": booking_hours(hours)})
    elif area == "new-taipei":
        seen = set()
        for row in json.loads(content):
            district = row["district"].strip()
            if district in seen:
                raise ValueError(f"Duplicate district {district}")
            seen.add(district)
            phones = [city_phone(n) for n in re.split(r"[、，,；;]", row["tel"])]
            days = re.fullmatch(r"星期([一二三四五六日天](?:、(?:星期)?[一二三四五六日天])*)", row["time"].strip())
            if not days or not row["method"].strip() or len(phones) != len(set(phones)):
                raise ValueError(f"Review changed pickup schedule, method or phone format in {district}")
            rows.append({"district": district, "phones": sorted(phones),
                         "weekdays": sorted({"一二三四五六日".index(k.replace("天", "日")) + 1 for k in
                                             re.findall(r"[一二三四五六日天]", days[1])}),
                         "method": row["method"].strip()})
    else:
        raise ValueError(f"Unknown bulky source area {area}")
    if {r["district"] for r in rows} != set(districts):
        raise ValueError(f"District coverage changed in {area}. Review the municipal edition.")
    return sorted(rows, key=lambda r: (r["district"], r.get("team", "")))


def merge_channels(service, snapshot):
    """Keep local eligibility, booking links, and district information lines alongside the published bookings."""
    area = service["area"]
    if snapshot["source_url"] != SOURCES[area][0]:
        raise ValueError(f"Unexpected booking publication in {area}")
    channels = service["channel"]
    names = {r["district"]: r["district_en"] for r in channels if r.get("district")}
    if set(names) != {r["district"] for r in snapshot["rows"]}:
        raise ValueError(f"Booking feed does not cover the reviewed districts in {area}")
    if area == "new-taipei":
        # These are the district booking entries. General enquiry lines, the online service,
        # and contacts from other publications have independent purposes.
        def managed(c):
            return c["kind"] == "phone" and c.get("district") and c.get("source_url") == CONTACT_DIRECTORY
        templates = {c["district"]: c for c in channels if managed(c)}
        if set(templates) != set(names):
            raise ValueError("Missing New Taipei district booking instructions")
        channels = [c for c in channels if not managed(c)]
    else:
        channels = list(channels)
    for row in snapshot["rows"]:
        district = row["district"]
        if area == "taipei":
            detail = {"en": f"Booking hours {row['hours']}. The team serves {row['villages']}.",
                      "zh-Hant-TW": f"預約時間 {row['hours']}。服務里別：{row['villages']}。"}
            channels.append({"kind": "phone", "district": district, "district_en": names[district],
                             "label": {"en": f"{row['team']} · village booking line", "zh-Hant-TW": row["team"] + "預約電話"},
                             "detail": detail, "source_url": TAIPEI, **phone_fields(row["phone"])})
        else:
            english_days = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
            listed_en = ", ".join(english_days[n - 1] for n in row["weekdays"])
            listed_zh = "、".join("一二三四五六日"[n - 1] for n in row["weekdays"])
            method = row["method"]
            method_en = "Ask the cleaning team for details." if method == "詳情請洽清潔隊" else f"The city describes the pickup method as “{method}”."
            template = templates[district]
            detail = {"en": f"{template['detail']['en']} The city lists pickup on {listed_en}. {method_en}",
                      "zh-Hant-TW": f"{template['detail']['zh-Hant-TW']} 公布清運日：週{listed_zh}。{method}。"}
            channels.extend({**template, **phone_fields(n), "detail": detail, "source_url": NEW_TAIPEI}
                            for n in row["phones"])
    return channels
