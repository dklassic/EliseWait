"""Combine reviewed Ministry visits with the city's fixed-site timetable and doorplates."""
import re
import unicodedata

WEEK = [1, 2, 3, 4, 5, 6, 7]
COLLECTION = [1, 2, 4, 5, 6]
FOUR_DAYS = [1, 2, 4, 5]
FIXED_TABLE = "https://epb.chiayi.gov.tw/News_Content.aspx?n=4116&s=954686"
HUZINEI = "https://epb.chiayi.gov.tw/News_Content.aspx?n=4116&s=815020"

# Each tuple contains the city's start, end, garbage days and recycling days.
# A second window keeps the Ministry sequence and gets its own stable URL.
FIXED = {
    "II10036": {
        1: ("興美六路、環興街口(興安國小)", "14:35", [("14:35", "15:05", COLLECTION, FOUR_DAYS)]),
        2: ("興美六路、湖美一路口", "15:10", [("15:10", "15:40", COLLECTION, FOUR_DAYS)]),
        3: ("環湖路、南京東街口", "15:45", [("15:45", "16:15", COLLECTION, FOUR_DAYS)]),
        4: ("健康十三路102號斜對面", "16:20", [("16:20", "16:50", COLLECTION, FOUR_DAYS)]),
        5: ("健康三路65號對面(羽球館)", "16:55", [("16:55", "17:25", COLLECTION, FOUR_DAYS)]),
    },
    "II10037": {
        1: ("垂楊路與興中街口(蘇周連宗祠前)-22點30至清晨3點整", "22:30", [
            ("22:30", "24:00", WEEK, [2, 5]), ("00:00", "03:00", WEEK, []), ("00:00", "01:30", [], [3, 6])]),
        2: ("中山路309號(中央噴水池旁土地銀行)3點20分至清晨5點20分", "03:20", [("03:45", "05:20", WEEK, [])]),
    },
    "II20003": {21: ("文雅街217號大樓前(定點)", "17:45", [
        ("17:45", "18:00", [2, 5, 6], []), ("17:50", "18:00", [1, 4], [1, 4])])},
    "II20015": {17: ("垂楊路、成仁街口（崇文國小校門口）", "20:00", [("19:40", "20:00", COLLECTION, [1, 4])])},
    "II20029": {28: ("文雅街2號文雅國小", "20:30", [("20:20", "20:30", [2, 5, 6], [])])},
    "II20038": {18: ("大寶鎮社區-定點15分", "19:15", [("19:15", "19:30", COLLECTION, FOUR_DAYS)])},
    "II20039": {5: ("大雅路二段234巷口（定點）", "17:45", [("17:45", "17:55", COLLECTION, [1, 4])])},
}

# These two address fields embed times superseded by the municipal sheet.
NIGHT_SITES = {1: "垂楊路（文化公園旁）", 2: "文化路（土地銀行旁）"}


def apply(rows, code, register, street=None):
    result = []
    fixed = FIXED.get(code, {})
    reviewed = set()
    for row in rows:
        seq, address = row["sequence"], row["addr"]
        # The two PM11062 registrations conflict on times and weekdays. Only
        # the stop corroborated by the fixed-site sheet can be placed on a date.
        if code == "II20039" and seq not in fixed:
            continue
        # The night run's last street segment lacks a civil-day assignment.
        # The 08:20 entry on the evening run is surrounded by evening times.
        if (code, seq) in {("II10037", 3), ("II20021", 18)}:
            continue
        point = register["points"].get(address)
        if point:
            row.update(point, point_basis="house_number", point_source_url=register["catalog"])
        if street and code == street["route_id"] and row["source_url"] == street["source_url"]:
            site = next((s for s in street["stops"] if s.get("point") and all(row[k] == s[k]
                         for k in ("id", "sequence", "addr", "time"))), None)
            if site:
                row.update(district=street["district"], lat=site["point"][0], lon=site["point"][1],
                           point_basis="road_intersection", point_source_url=street["sources"][0])
        if code == "II10036":
            if row["route"] != "PM11043路線":
                raise ValueError("Review the Huzinei operating assignment")
            row["days"]["recycling"] = FOUR_DAYS
            row["window_source_url"] = HUZINEI
        if seq in fixed:
            original, at, windows = fixed[seq]
            if (address, row["time"]) != (original, at):
                raise ValueError(f"City/Ministry crosswalk changed for {code} #{seq}")
            reviewed.add(seq)
            for i, (start, end, garbage, recycling) in enumerate(windows):
                visit = dict(row, time=start, end_time=end, window_source_url=FIXED_TABLE)
                # The city lists these two materials. Food retains its original
                # published start only on the unchanged daytime stop and days.
                food = [d for d in row["days"]["food"] if d in garbage] if at == start and code != "II10037" else []
                visit["days"] = {"garbage": garbage, "recycling": recycling, "food": food}
                if code == "II10037":
                    visit["addr"] = NIGHT_SITES[seq]
                if i:
                    visit["window_part"] = start.replace(":", "") + "-" + end.replace(":", "")
                    visit["id"] += "-" + visit["window_part"]
                result.append(visit)
        else:
            normalized = unicodedata.normalize("NFKC", address)
            # Timetables can give a route segment as text without an arrow.
            if re.search(r"至|[~～]|[路街巷弄口號]往[東西南北]", normalized):
                row["visit_kind"] = "segment"
            for note in re.findall(r"\(([^()]*)\)", normalized):
                condition = re.fullmatch(r"(?:定點垃圾桶\s*|每)?[週周]([一二三四五六日](?:、[週周]?[一二三四五六日])*)", note)
                if condition:
                    days = {"一二三四五六日".index(day) + 1 for day in condition[1] if day in "一二三四五六日"}
                    row["days"] = {k: [d for d in ds if d in days] for k, ds in row["days"].items()}
                elif re.search(r"(?:週|周|星期|禮拜)[一二三四五六日]", note):
                    raise ValueError(f"Review new service-day note {note} on {row['id']}")
            result.append(row)
    if reviewed != fixed.keys():
        raise ValueError(f"City fixed-site crosswalk is incomplete on {code}")
    return result
