"""Read an alternate published distribution for an unavailable municipal static feed."""
import argparse
import csv
import io
import json
from pathlib import Path

from weekly_csv import mirror_csv
from weekly_io import catalogue, checked_url, digest, distributions, download


def static_csv(dataset, primary):
    meta = catalogue(dataset)
    files = distributions(meta, "CSV")
    if len(files) != 1:
        raise ValueError(f"Expected one licensed CSV on government dataset {dataset}")
    file = files[0]
    url = file["resourceDownloadUrl"]
    if dataset != "7003":
        checked_url(primary, {"data.kcg.gov.tw"})
        if url != primary:
            raise ValueError(f"Kaohsiung register and catalogue URLs differ on {dataset}")
        return mirror_csv(meta, file, 32 << 20)

    # National checks of dataset 7003 previously returned a superseded permit list.
    # Use only the city's own second distribution of the exact same resource.
    original = "https://soa.tainan.gov.tw/Api/Service/Get/e2ca280f-f72b-4a69-a8dc-af15e40bda32"
    alternate = "https://data.tainan.gov.tw/File/ResourceCsvDownload/e2ca280f-f72b-4a69-a8dc-af15e40bda32"
    if primary != original or url != alternate or not any(
            item["resourceDownloadUrl"] == primary for item in distributions(meta, "JSON")):
        raise ValueError("Tainan changed its approved permit distributions")
    raw = download(url, {"data.tainan.gov.tw"}, 32 << 20)
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    required = {"申請協會", "申請位置", "區域", "里別", "核定編號", "核准設置期間"}
    if not required <= set(reader.fieldnames or []):
        raise ValueError("Missing Tainan permit columns")
    rows = list(reader)
    if not rows or any(None in row or None in row.values() for row in rows):
        raise ValueError("Incomplete Tainan municipal permit CSV")
    # Match the city's JSON envelope for the existing period, placement and pin validator.
    body = json.dumps({"success": True, "errorCode": 0, "data": rows}, ensure_ascii=False).encode()
    return body, {"url": url, "sha256": digest(raw)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset")
    parser.add_argument("primary")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    body, provenance = static_csv(args.dataset, args.primary)
    args.output.write_bytes(body)
    print(json.dumps(provenance))
