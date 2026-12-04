"""Compare public clothing rosters and candidate data with the separately reviewed inventories."""
import argparse
import csv
import io
from pathlib import Path
import unicodedata
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from weekly_io import ROOT, catalogue, checked_url, digest, distributions, download, json_bytes, read_json, stamp, write

YUNLIN_INDEX = "https://opendata.yunlin.gov.tw/Common/OpenDataFileHit.ashx?fsn=89C1F832EB501343"


def csv_rows(payload, fields):
    reader = csv.DictReader(io.StringIO(payload.decode("utf-8-sig")))
    if not reader.fieldnames or not set(fields) <= set(reader.fieldnames):
        raise ValueError(f"Missing CSV columns {fields}")
    rows = list(reader)
    if any(None in row or any(row.get(field) is None for field in fields) for row in rows):
        raise ValueError("Malformed CSV row")
    return rows


def resource(number):
    files = distributions(catalogue(number), "CSV")
    if len(files) != 1:
        raise ValueError(f"Expected one CSV distribution on dataset {number}")
    return files[0]


def address(value):
    return "".join(unicodedata.normalize("NFKC", value).split()).replace("臺", "台")


def chiayi():
    dataset = resource(52385)
    rows = csv_rows(download(dataset["resourceDownloadUrl"], {"data.chiayi.gov.tw"}), ["編號", "申請設置地點"])
    addresses = {}
    for row in rows:
        number, place = row["編號"].strip(), row["申請設置地點"].strip()
        if not number or not place or number in addresses:
            raise ValueError("Invalid or duplicate Chiayi roster number")
        addresses[number] = place
    count = dataset.get("resourceAmount")
    if not rows or (str(count).isdigit() and len(rows) != int(count)):
        raise ValueError("Incomplete Chiayi roster")
    snapshot = read_json(ROOT / "data/snapshots/chiayi-city-clothing-bins.json")
    listed = {address(a) for a in addresses.values()}
    reviewed = {address(r["addr"]) for r in snapshot["records"]}
    missing = [r["addr"] for r in snapshot["records"] if address(r["addr"]) not in listed]
    details = {"detail": "City addresses are compared with the reviewed inventory. New or moved bins need placement evidence.",
               "published": len(snapshot["records"]), "matched": len(snapshot["records"]) - len(missing),
               "missing_reviewed_addresses": missing,
               "roster_only_addresses": sorted(a for a in set(addresses.values()) if address(a) not in reviewed)}
    return {"edition": dataset["resourceDescription"], "roster": addresses}, details


def national_pages(source, fetch=download):
    """Use the CSV URL and public download parameters published in the national catalogue."""
    url = urlsplit(checked_url(source, {"data.moenv.gov.tw"}))
    if url.path.lower() != "/api/v2/wr_p_250":
        raise ValueError("Changed Ministry site register endpoint")
    params = dict(parse_qsl(url.query))
    params.update(format="CSV", limit="1000")
    rows = []
    ids = set()
    fields = ["no", "county_code", "site_name", "address", "service_type", "item"]
    for offset in range(0, 200000, 1000):
        params["offset"] = str(offset)
        page_url = urlunsplit(url._replace(query=urlencode(params)))
        page = csv_rows(fetch(page_url, {"data.moenv.gov.tw"}), fields)
        for row in page:
            if not row["no"] or row["no"] in ids:
                raise ValueError("Duplicate serial number in Ministry data")
            ids.add(row["no"])
        rows.extend(page)
        if len(page) < 1000:
            if not rows:
                raise ValueError("Empty Ministry site register")
            return rows
    raise ValueError("Ministry site register exceeded the pagination limit")


def national():
    candidates = {}
    rows = national_pages(resource(163144)["resourceDownloadUrl"])
    for row in rows:
        if "舊衣類" in row["item"].split(",") and "回收" in row["service_type"].split(","):
            candidates[row["no"]] = [row[k] for k in ("county_code", "site_name", "address", "service_type", "item")]
    if not candidates:
        raise ValueError("The Ministry file contains no clothing recycling candidates. Check the category fields.")
    return {"register_rows": len(rows), "candidates": candidates}, {
        "detail": "Potential clothing services from WR_P_250. The supplied fields do not establish a public bin or its coordinates.",
        "candidate_count": len(candidates), "county_codes": len({v[0] for v in candidates.values()})}


def kaohsiung():
    fields = ["設置地點", "行政區", "所屬社會福利團體"]
    rows = csv_rows(download(resource(86419)["resourceDownloadUrl"], {"data.kcg.gov.tw"}), fields)
    addresses = sorted([row[k].strip() for k in fields] for row in rows)
    if not rows or any(not entry[0] or not entry[1] for entry in addresses):
        raise ValueError("Kaohsiung clothing download is empty or lacks placements")
    return {"count": len(rows), "sha256": digest(json_bytes(addresses))}, {
        "detail": "The newer bureau permit register takes precedence. Compare a changed open file with that register.",
        "open_file_addresses": len(rows),
        "permit_register": "https://ksepb.kcg.gov.tw/FileList/form?SubCategoryID=ee1300fe-36ef-415a-99ac-99bb4ebf4884"}


def yunlin():
    # The county's catalogue links this durable download alias. The national mirror has linked an obsolete filename.
    rows = csv_rows(download(YUNLIN_INDEX, {"opendata.yunlin.gov.tw", "ws.yunlin.gov.tw"}), ["標題", "網址"])
    if not rows:
        raise ValueError("Empty Yunlin publication index")
    files = {}
    for row in rows:
        url = checked_url(row["網址"].strip(), {"www.ylepb.gov.tw"})
        if not urlsplit(url).path.lower().endswith(".csv") or url in files:
            raise ValueError("Review the changed Yunlin publication format")
        raw = download(url, {"www.ylepb.gov.tw"})
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp950")
        lines = list(csv.reader(io.StringIO(text)))
        if len(lines) < 2 or not any("核准" in part for line in lines[:4] for part in line):
            raise ValueError("Yunlin roster is missing its permit statement")
        files[url] = {"title": row["標題"], "sha256": digest(raw),
                      "permit_header": next(part for line in lines[:4] for part in line if "核准" in part)}
    return {"files": files}, {"detail": "Compare the dated operator permit terms with the current county register.",
                              "publications": len(files)}


SOURCES = {"chiayi-city-clothing-roster": (52385, chiayi), "national-clothing-candidates": (163144, national),
           "kaohsiung-clothing-open-roster": (86419, kaohsiung), "yunlin-clothing-publications": (41862, yunlin)}


def update(state, sources=SOURCES):
    reports = {}
    failed = False
    for key, (number, fetch) in sources.items():
        try:
            baseline = state.get(key)
            edition, details = fetch()
            changed = baseline != edition
            if key == "national-clothing-candidates" and baseline and edition["register_rows"] < baseline["register_rows"] * 0.8:
                raise ValueError("Ministry register lost over 20% of its rows; verify the release")
            result = {"status": "changed" if changed else "unchanged", "catalog": f"https://data.gov.tw/dataset/{number}", **details}
            for member in ("roster", "candidates"):
                if baseline and member in edition:
                    before, after = baseline[member], edition[member]
                    result["added"] = len(after.keys() - before.keys())
                    result["removed"] = len(before.keys() - after.keys())
                    result["changed"] = sum(before[k] != after[k] for k in before.keys() & after.keys())
            if details.get("missing_reviewed_addresses"):
                result["status"] = "review_required"
            state[key] = edition
            reports[key] = result
        except Exception as exc:
            # The Ministry distribution is published with a portal-issued download key. Avoid exposing query strings.
            detail = str(exc).split("?")[0]
            reports[key] = {"status": "failed", "catalog": f"https://data.gov.tw/dataset/{number}", "detail": detail}
            failed = True
    return reports, failed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=ROOT / "target/weekly-clothing-report.json")
    args = parser.parse_args()
    path = ROOT / "data/weekly/clothing.json"
    state = read_json(path, {})
    reports, failed = update(state)
    write(path, json_bytes(state))
    write(args.report, json_bytes({"checked_at": stamp(), "sources": reports}))
    for key, result in reports.items():
        print(f"{key}: {result['status']}")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
