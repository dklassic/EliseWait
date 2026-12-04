"""Match the provider's numbered resident stop lists to the current Ministry rows."""
from collections import Counter
import hashlib
import json
import re
from unicodedata import normalize


def route_pages(review, area, records):
    pages = []
    for route in review["routes"]:
        if route["area"] != area:
            continue
        if not re.fullmatch(r"https://www\.bstruck\.hinet\.net/Page/prediction_timeWin\.aspx\?run_id=\d+&cid=\d+", route["url"]):
            raise ValueError("Invalid 清運e點通 public route URL")
        ids = route["visits"]
        if not ids or len(set(ids)) != len(ids):
            raise ValueError("Invalid 清運e點通 selected visit list")
        rows = [r for r in records if r.get("route_id") == route["route"] and r["district"] == route["district"]]
        by_id = {r["id"]: r for r in rows}
        counts = Counter(normalize("NFKC", r["addr"]).strip() for r in rows)
        provider = route.get("provider_positions")
        if provider is not None and (set(provider) != set(ids) or len(set(provider.values())) != len(ids)
                or any(type(n) is not int or not 1 <= n <= route["provider_rows"] for n in provider.values())):
            raise ValueError("Invalid 清運e點通 operator stop numbers")
        positions = []
        for visit in ids:
            row = by_id.get(visit)
            if row is None or row.get("source_url") != route["source_url"] or not row.get("days", {}).get("garbage"):
                break
            name = normalize("NFKC", row["addr"]).strip()
            if counts[name] != 1 or (provider is None and not 1 <= row["sequence"] <= route["provider_rows"]):
                break
            if provider is None:
                positions.append([row["sequence"], name])
            elif row["route"] == route["label"] and row["days"]["garbage"] == route["garbage_days"]:
                positions.append([row["sequence"], provider[visit], name])
            else:
                break
        encoded = json.dumps(positions, ensure_ascii=False, separators=(",", ":")).encode()
        if len(positions) == len(ids) and hashlib.sha256(encoded).hexdigest() == route["matched_names_sha256"]:
            page = {key: route[key] for key in ("route", "label", "url", "visits")} | {"checked": review["checked"]}
            if provider is not None:
                page["provider_positions"] = provider
            pages.append(page)
    return pages
