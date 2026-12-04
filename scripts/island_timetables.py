"""Resident visits reviewed against the Kinmen and Lienchiang local collection publications."""

BEIGAN_NOTICE = "https://www.matsu-news.gov.tw/news/article/240609"
# Named stops in the township's April departure notice that are uniquely
# identifiable in the Ministry edition. Keep the original Ministry visit IDs.
BEIGAN_DEPARTURES = {
    "午沙村": ("19:00", "19:00"), "北竿鄉消防分隊": ("19:15", "19:15"),
    "塘岐村中正路後方": ("19:18", "19:18"), "塘岐村復興路口": ("19:24", "19:23"),
    "北竿鄉警察所": ("19:30", "19:30"), "上村": ("19:35", "19:33"),
    "坂里村": ("19:45", "19:38"), "白沙村": ("19:50", "19:45"),
    "芹壁村": ("20:00", "20:00"), "橋仔村": ("20:10", "20:10"),
}
BEIGAN_UNRESOLVED = {"后沃村", "定點回收站"}
JUGUANG = "https://www.chukuang.gov.tw/chhtml/Detail/2569?mcid=85846"
# Each Xiju entry must be identifiable to a resident. Numbered, unnamed stations,
# institutional service and the power plant are outside this reviewed subset.
NAMED_STOPS = {
    "Z20920003": {"良健機車行", "介壽商場", "介壽廣場", "介壽公車總站", "介壽村獅子市場", "郁軒麵包店", "華記麻辣店"},
    "Z21120002": {"英雄館", "青帆碼頭", "陳元帥廟", "鄉公所", "上田沃", "西坵村", "下田沃"},
}
EXCLUDED = {
    "W89220002": {"隊部"},
    "W89220003": {"清潔隊-隊部 第二趟出發"},
    "W89220004": {"金西守備隊"},
    "W89120003": {"金門監獄"},
}
SEGMENTS = {"烈嶼國中路段", "西方街道頭尾", "西方巡收", "下田巡收"}


def apply(code, rows):
    if code in NAMED_STOPS:
        found = {r["addr"] for r in rows}
        if not NAMED_STOPS[code] <= found:
            raise ValueError(f"Named pickup changed on {code}")
        rows = [r for r in rows if r["addr"] in NAMED_STOPS[code]]
    if code in EXCLUDED:
        rows = [r for r in rows if r["addr"] not in EXCLUDED[code]]
    if code == "Z21020001" and {r["addr"] for r in rows} != BEIGAN_DEPARTURES.keys() | BEIGAN_UNRESOLVED:
        raise ValueError("Beigan Ministry stop identities have changed")
    for row in rows:
        if code == "Z21020001":
            row["departure_source_url"] = BEIGAN_NOTICE
            # The newer township list has two more stops, omits an unnamed
            # station and spells the second village differently.
            row["route_complete"] = False
            if row["addr"] in BEIGAN_DEPARTURES:
                original, departure = BEIGAN_DEPARTURES[row["addr"]]
                if row["time"] != original:
                    raise ValueError(f"Changed Beigan Ministry minute at {row['addr']}")
                if original != departure:
                    row["previous_visit"] = {"sequence": row["sequence"], "time": original}
                row["time"] = departure
                row["time_basis"] = "departure"
            else:
                row["time_basis"] = "superseded"
        if code == "W89420002" and row["addr"] in SEGMENTS:
            row["visit_kind"] = "segment"
        if code == "Z21120002" and row["addr"] in {"上田沃", "西坵村", "下田沃"}:
            row["visit_kind"] = "locality"
        if code in {"Z21120001", "Z21120002"}:
            # The township suspended Friday collection effective 2023-07-01.
            # Sunday township service has no confirmed pickup times on these route tables.
            for stream, days in row["days"].items():
                if 5 in days:
                    row.setdefault("days_correction", {})[stream] = {
                        "original_days": days, "source_url": JUGUANG, "verified_from": "2023-07-01"}
                    row["days"][stream] = [day for day in days if day != 5]
    return rows
