"""Apply independently reviewed Penghu operator timetables to Ministry visit identities."""

import json
from pathlib import Path
import re


def apply_windows(rows, code, index):
    """Retain the local order for Magong and add independently matched Xiyu windows."""
    entries = index["routes"].get(code)
    if entries is None:
        return rows, True
    district = rows[0]["district"]
    municipal_order = district == "馬公市"
    source = index["sources"][district]
    by_id = {r["id"]: r for r in rows}
    selected = set()
    sequences = set()
    for visit, prior, sequence, start, end, county_match in entries:
        row = by_id.get(visit)
        if row is None or row["time"] != prior or visit in selected or sequence in sequences:
            raise ValueError(f"Review the municipal timetable for {visit}: identity, source time or order changed")
        if (type(sequence) is not int or sequence < 1 or type(county_match) is not bool
                or not all(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", clock) for clock in (start, end))
                or not start < end):
            raise ValueError(f"Invalid municipal pickup window on {visit}")
        if not municipal_order and (sequence != row["sequence"] or start != prior or not county_match):
            raise ValueError(f"Xiyu only accepts matched county and township windows for {visit}")
        selected.add(visit)
        sequences.add(sequence)
        # The original Magong route 1 was already public with time and sequence in saved links.
        if code == "X88020001" and (row["sequence"], prior) != (sequence, start):
            row["previous_visit"] = {"sequence": row["sequence"], "time": prior}
        row.update(sequence=sequence, time=start, end_time=end, window_source_url=source["timetable"])
        if county_match:
            row["window_dataset_url"] = source["dataset"]
    if municipal_order:
        if code == "X88020001" and selected != by_id.keys():
            raise ValueError("Review existing Magong route 1 visits before changing saved links")
        # New records need a local time and order plus the Ministry's stop-specific weekday flags.
        return [r for r in rows if r["id"] in selected], False
    return rows, True


def read_windows():
    path = Path(__file__).resolve().parents[1] / "data/stop-windows/penghu.json"
    return json.loads(path.read_text())
