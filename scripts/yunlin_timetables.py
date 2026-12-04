"""Scope Beigang’s 2026 runs, Kouhu localities and disputed Citong garbage weekdays."""
import re

KOUHU = "https://kouhu.yunlin.gov.tw/News_Content.aspx?n=22590&s=548551"
CITONG_MAP = "https://www.gup.com.tw/garbageMap/"
# At these four named visits, the operator's garbage weekdays and the Ministry
# timetable differ. Publish only the days confirmed by both after the review.
CITONG_DAYS = {
    "P64720002": (18, "元利號柑仔店", "19:30", [1, 2, 4, 5, 7], [1, 2, 4, 5, 6]),
    "P64720003": (3, "僑和國小", "16:35", [1, 2, 4, 5, 6], [2, 6]),
    "P64720004": (6, "興中和興宮", "17:20", [1, 2, 4, 5, 6], [1, 2, 5, 6]),
    "P64720005": (8, "溪美東籬社區", "17:40", [1, 2, 4, 5, 6], [1, 2, 4, 6]),
}

def confirm_citong(rows, code):
    sequence, address, minute, ministry, operator = CITONG_DAYS[code]
    found = [row for row in rows if (row["sequence"], row["addr"], row["time"]) == (sequence, address, minute)]
    if len(found) != 1 or found[0]["days"]["garbage"] != ministry:
        raise ValueError(f"Recheck the operator/Ministry weekday discrepancy on Citong {code} #{sequence}")
    row = found[0]
    row["days_correction"] = {"garbage": {
        "original_days": ministry, "source_url": CITONG_MAP, "verified_from": "2026-12-04",
        "unconfirmed_days": sorted(set(ministry) ^ set(operator)),
    }}
    row["days"]["garbage"] = sorted(set(ministry) & set(operator))


# A truck returns partway through these published runs. The weekday columns
# repeat unchanged after the return and do not identify the continuing vehicle.
RETURN = {
    "P65120013": (23, "臨水夫人【卸廚餘桶】【回收車返回】"),
    "P65120014": (23, "回收車或垃圾車返回隊部"),
}
# Operational turns, a repeated minute and ambiguous descriptions have no
# independently identifiable household collection location in this edition.
SKIP = {
    "P65120011": {"第一停車場繞一圈", "民生路、益安路口【卸廚餘桶】"},
    "P65120012": {"接東西引道"},
    "P65120014": {"公園路305號(迴轉)", "公園路274巷31弄「卸廚餘桶」", "天佑加油站折返", "北港寶座(新德路、天祥路路口折返)"},
    "P65120016": {"雜貨店"},
    "P65120019": {"全家便利商店", "雲165迴轉"},
    "P65110020": {"農場", "剦豬舍區"},
}


def apply(rows, code, source_rows):
    if code in CITONG_DAYS:
        confirm_citong(rows, code)
        return rows
    if not rows or rows[0]["district"] not in ("口湖鄉", "北港鎮"):
        return rows
    if rows[0]["district"] == "口湖鄉":
        for row in rows:
            row.update(visit_kind="locality", route_order_known=False, route_complete=False, local_timetable_url=KOUHU)
        return rows
    if any(not row["route"].startswith("115年") for row in rows):
        raise ValueError(f"Recheck the Beigang service year and route constraints on {code}")
    if code in RETURN:
        seq, caption = RETURN[code]
        if not any(cells[:2] == [str(seq), caption] for cells in source_rows):
            raise ValueError(f"Recheck Beigang evening truck return on {code}")
        rows = [row for row in rows if row["sequence"] < seq]
    skip = SKIP.get(code, set())
    if not skip <= {row["addr"] for row in rows}:
        raise ValueError(f"Recheck Beigang operational entries on {code}")
    output, seen = [], set()
    ordered = all(a["time"] <= b["time"] for a, b in zip(rows, rows[1:]))
    for row in rows:
        identity = (row["addr"], row["time"])
        if row["addr"] in skip or identity in seen:
            continue
        seen.add(identity)
        row["service_year"] = 2026
        if not ordered:
            row["route_order_known"] = False
        if re.search(r"沿街|沿路|左轉|東向至|至.+(?:路口|號段|路)$|(?:路|街|鄉道|巷)$|^雲\d+$", row["addr"]):
            row["visit_kind"] = "segment"
        output.append(row)
    return output
