# /// script
# requires-python = ">=3.12"
# dependencies = ["pyproj==3.8.0"]
# ///
"""Rebuild Kinmen address matches from an accepted local county register."""
import argparse
import json
from pathlib import Path

from weekly_io import ROOT, digest, read_json, write
from weekly_kinmen import build_points, row_digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("register", type=Path)
    index = ROOT / "data/stop-locations/kinmen.json"
    parser.add_argument("--snapshot", type=Path, default=ROOT / "data/snapshots/kinmen-reviewed-stop-schedule.json")
    parser.add_argument("--output", type=Path, default=index)
    args = parser.parse_args()
    raw = args.register.read_bytes()
    rows = json.loads(raw)
    accepted = read_json(index)
    if digest(raw) != accepted["sha256"] and row_digest(rows) != accepted.get("rows_sha256"):
        raise ValueError("Kinmen Civil Affairs register does not match the accepted release")
    accepted["points"] = build_points(rows, read_json(args.snapshot)["records"])
    write(args.output, (json.dumps(accepted, ensure_ascii=False, indent=2) + "\n").encode())
    print(len(accepted["points"]), "unique mapped Kinmen township/address pairs")


if __name__ == "__main__":
    main()
