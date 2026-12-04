"""Reconcile Ji'an's edition 6.0 fixed stops against the published Ministry run and visit IDs."""

WINDOW_SOURCE = "https://www.ji-an.gov.tw/clean/news/RcffdTzw7ukv"
REGULAR = [1, 2, 4, 5, 7]

# Exact Ministry address and start guard the join. Printed township roster numbers identify
# independent sites, not a vehicle sequence; keep the Ministry sequence for each matched run.
# None means that the two publications do not identify the same site or set of material days.
SITES = {
    "U97300012": [
        ("自立路二段75巷與自治路口", "15:50", ("吉昌村・自立路二段75巷與自治路口", "15:50", "16:10", [1, 4])),
    ],
    "U97300013": [
        ("勝安村/自強路慈惠四街口/KEL-6283", "15:50", ("勝安村・自強路慈惠四街口", "15:50", "16:10", [1, 4])),
    ],
    "U97310014": [
        ("永安村/榮安公園(靠明仁二街)/KEJ-2536", "15:20", ("永安村・榮安公園（靠明仁二街）", "15:20", "15:40", [2, 5])),
        ("太昌村/太昌路610號對面/KEJ-2536", "15:50", ("太昌村・太昌路610號對面", "15:50", "16:10", [2, 5])),
    ],
    "U97300015": [
        ("吉安村/億福橋(吉興一街416號)/KEU-3151", "15:20", None),
        ("慶豐村/慶南三街與慶豐九街口/KEU-3151", "15:50", ("慶豐村・慶南三街與慶豐九街口", "15:50", "16:10", [1, 5])),
    ],
    "U97310016": [
        ("吉安村/吉昌一街靠公所後方/KEP-7708", "15:20", ("吉安村・吉昌一街靠公所後方", "15:20", "15:40", [4, 7])),
        ("福興村/福興市場/KEP-7708", "15:50", ("福興村・福興市場前", "15:50", "16:10", [4, 7])),
    ],
    "U97310017": [
        ("南昌村/吉安火車站/KEU-3150", "15:30", ("南昌村・吉安火車站", "15:30", "15:50", [2, 5])),
        ("宜昌村/南昌停車場/KEU-3150", "15:55", ("宜昌村・中山路38號對面（南昌停車場）", "15:55", "16:15", [2, 5])),
    ],
    "U97310018": [
        ("永興村/全民住宅社區-警衛室前/KEP-7712", "14:40", ("永興村・全民住宅社區警衛室前", "14:40", "15:00", [2, 7])),
        ("永興村/吉興路三段159號/KEP-7712", "15:20", ("永興村・往南下450公尺，耶和華見證人王國聚會所前（吉興路三段159號）", "15:20", "15:40", [2, 7])),
        ("稻香村/稻香國小門口/KEP-7712", "15:50", ("稻香村・稻香國小門口旁", "15:50", "16:10", [2, 7])),
    ],
    "U97310019": [
        ("光華村/華工六路90巷籃球場/AAE-630", "14:30", ("光華村・華工六路90巷籃球場", "14:50", "15:10", [2, 7])),
        ("干城村/吉安路六段206號(干城部落籃球場)/AAE-630", "15:10", ("干城村・吉安路六段206號旁（干城部落籃球場）", "15:20", "15:40", [2, 7])),
        ("南華村/吉安路五段與南華二街口/AAE-630", "15:40", ("南華村・吉安路五段與南華二街口", "15:50", "16:10", [2, 7])),
    ],
    "U97310020": [
        ("仁和村/南海五街(靠知卡宣公園)/KEP-7710", "15:20", None),
        ("東昌村/東海十街與東海六街口/KEP-7710", "15:50", ("東昌村・東海十街與東海六街口", "15:50", "16:10", [4, 7])),
    ],
    "U97310021": [
        ("仁安村/南海四街163巷口(牌樓西側)/KEU-6173", "15:00", None),
        ("仁里村/仁愛新城公園旁/KEU-6173", "15:30", ("仁里村・仁愛新城公園旁", "15:30", "15:50", [1, 5])),
        ("仁里村/私立立德幼兒園旁/KEU-6173", "16:00", ("仁里村・私立立德幼兒園旁", "16:00", "16:20", [1, 5])),
    ],
}


def apply(rows, code):
    if code not in SITES:
        return rows
    expected = SITES[code]
    if len(rows) != len(expected):
        raise ValueError(f"{code}: recheck Ji'an fixed stops after the published run changed")
    result = []
    for sequence, (row, (original, old_time, site)) in enumerate(zip(rows, expected), 1):
        if (row["sequence"], row["district"], row["addr"], row["time"]) != (sequence, "吉安鄉", original, old_time):
            raise ValueError(f"{code} #{sequence}: recheck Ji'an site identity")
        if site is None:
            continue
        address, start, end, recycling = site
        if row["days"] != {"garbage": REGULAR, "food": REGULAR, "recycling": recycling}:
            raise ValueError(f"{code} #{sequence}: recheck Ji'an material weekdays")
        result.append(dict(row, route=f"吉安鄉定時定點 · {code}", addr=address,
                           time=start, end_time=end, window_source_url=WINDOW_SOURCE))
    return result
