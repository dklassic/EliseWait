"""Apply independently reviewed Penghu operator timetables to Ministry visit identities."""

from collections import Counter
import csv
import json
import unicodedata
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


COUNTY_DIRECTORY = Path(__file__).resolve().parents[1] / "data/stop-windows/penghu-county"
MAGONG = "113083"
XIYU = "113112"
BAISHA = "157219"
DISTRICTS = {MAGONG: "馬公市", XIYU: "西嶼鄉", BAISHA: "白沙鄉"}


def county_key(route, address):
    # Keep all place name text. Width/spacing variants are present in the releases.
    return (route, "".join(unicodedata.normalize("NFKC", address).split()))


def reconcile_published_editions(visits, index):
    changes = []
    for dataset in (MAGONG, XIYU):
        with (COUNTY_DIRECTORY / (dataset + '.csv')).open(encoding='utf-8-sig', newline='') as source:
            changes.extend(reconcile_county_windows(dataset, csv.DictReader(source), visits, index))
    return changes


def reconcile_county_windows(dataset, county_rows, visits, index):
    """Reconcile only the fields supported by the reviewed operator timetable."""
    if dataset == BAISHA:
        return []  # Ministry and local editions conflict and Jibei is seasonal.
    county = {}
    for row in county_rows:
        if dataset == MAGONG:
            key = county_key(f"路線{row['路線']}車", row['清運地點'])
            period = (row['清運時間開始'][:5], row['清運時間結束'][:5])
        else:
            route = {'北部車': '北區', '中部車': '中區', '南部車': '南區'}.get(row['路線'])
            key = county_key(route, row['清運區'] + '村' + row['清運站'])
            period = (row['清運時間-開始-'][:5], row['清運時間-結束-'][:5])
        county.setdefault(key, []).append(period)

    district = DISTRICTS[dataset]
    local = {entry[0]: (route, *entry[3:5]) for route, entries in index['routes'].items() for entry in entries}
    source = index['sources'][district]
    scoped = [v for v in visits if v['district'] == district]
    names = Counter(county_key(v['route'], v['addr']) for v in scoped)
    changes = []
    for v in scoped:
        if v['id'] not in local:
            continue
        route, start, end = local[v['id']]
        if (route, start) != (v['route_id'], v['time']):
            raise ValueError(f"Reviewed route or start changed for {v['id']}")
        key = county_key(v['route'], v['addr'])
        periods = county.get(key, [])
        corroborated = names[key] == 1 and periods == [(start, end)]
        fields = ('window_dataset_url', 'window_source_url', 'end_time')
        before = {field: v[field] for field in fields if field in v}
        if corroborated:
            v.update(window_dataset_url=source['dataset'], window_source_url=source['timetable'], end_time=end)
        else:
            v.pop('window_dataset_url', None)
            if dataset == XIYU:
                v.pop('end_time', None)
                v.pop('window_source_url', None)
        after = {field: v[field] for field in fields if field in v}
        if before != after:
            changes.append({'visit': v['id'], 'before': before, 'after': after, 'county_windows': periods})
    return changes
