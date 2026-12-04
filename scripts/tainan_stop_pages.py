"""Cross-check the city's resident stop keys against the licensed municipal timetable."""
import re
from unicodedata import normalize
from urllib.parse import urlencode


def address(text):
    return "".join(normalize("NFKC", text).split())


def tainan_stop_pages(status, records):
    if (status["source_url"] != "https://clean.tnepb.gov.tw/schedule-detailed.aspx"
            or not re.fullmatch(r"[0-9]{3}", status["district_code"]) or status["weekdays"] != [5]):
        raise ValueError("Invalid Tainan resident page review")
    refs = status["stops"]
    if (len({r["card"] for r in refs}) != len(refs) or len({r["sequence"] for r in refs}) != len(refs)
            or any(not re.fullmatch(r"[0-9]+", r["card"]) for r in refs)):
        raise ValueError("Invalid or duplicate Tainan stop locator")
    by_sequence = {}
    for row in records:
        if row.get("route_id") == status["route_id"] and row.get("district") == status["district"]:
            by_sequence.setdefault(row["sequence"], []).append(row)
    verified = []
    for ref in refs:
        candidates = by_sequence.get(ref["sequence"], [])
        if len(candidates) != 1:
            continue
        row = candidates[0]
        if (row["time"] != ref["time"] or address(row["addr"]) != address(ref["addr"])
                or not set(status["weekdays"]) <= set(row["days"].get("garbage", []))):
            continue
        period = "3" if row["time"] >= "18:00" else "2" if row["time"] >= "12:00" else "1"
        params = urlencode({"seq":ref["card"], "keywordaddr":ref["addr"], "area":status["district_code"],
                            "weekday":"5", "time":period, "type":"1,2"})
        verified.append({**{key:row[key] for key in ("id","route_id","district","sequence","addr","time")},
                         "operator_route":status["operator_route"], "url":"https://clean.tnepb.gov.tw/index.aspx?" + params})
    return verified
