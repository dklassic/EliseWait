"""Cross-check resident-visible Keelung route pages against the city CSV and the two Ministry editions offline."""
import argparse
import csv
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
TW = timezone(timedelta(hours=8))
CLOCK = r'(?:[01][0-9]|2[0-3]):[0-5][0-9]'
WINDOW = re.compile(rf'原訂班表時間： ({CLOCK}) ~ ({CLOCK})')
DISTRICTS = ('中山區', '中正區', '仁愛區', '信義區', '安樂區', '七堵區', '暖暖區')
MINISTRY = 'https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEINFO&dbid='


def read_json(file):
    return json.loads(file.read_text())


def timetable(capture, label):
    locator = urlsplit(capture['url'])
    path, _, query = locator.fragment.partition('?')
    fields = parse_qs(query)
    if (locator.scheme != 'https' or locator.netloc != 'green-cycle.klcg.gov.tw' or locator.path != '/'
            or locator.query or path != '/routesScheduleStopsList' or fields.get('routeName') != [label]
            or set(fields) != {'routeName', 'routeId'} or len(fields['routeId']) != 1
            or not re.fullmatch('[0-9a-f]{24}', fields['routeId'][0]) or '清運路線/時刻表' not in capture['title']):
        raise ValueError(f'Unexpected public route link for {label}')
    lines = [line.strip() for line in capture['text'].splitlines()]
    if label not in lines or not any(line.startswith('更新頻率:') for line in lines):
        raise ValueError(f'Route heading or status control missing on {label}')
    points = []
    for i, line in enumerate(lines):
        if not line.startswith('原訂班表時間'):
            continue
        window = WINDOW.fullmatch(line)
        if not i or not window or window[1] > window[2] or not lines[i - 1]:
            raise ValueError(f'Unrecognized public pickup window in {label}')
        address = lines[i - 1]
        # Flutter can expose its first stop's clock before its long, wrapped address.
        if address in (label, '中心區域定位點'):
            if points or i + 2 >= len(lines) or lines[i + 2] not in ('已清運', '未清運', '已到站'):
                raise ValueError(f'Ambiguous first pickup window in {label}')
            address = lines[i + 1]
        points.append((address, window[1], window[2]))
    if not points:
        raise ValueError(f'No printed stops on {label}')
    return points


def second_trip_offset(code, table, diagram, stops, printed):
    # The Ministry sometimes prints *two* separately named trips as a single numbered table.
    first, sep, trip = code.partition('-')
    if not sep or trip != '2' or len(stops) < 2 or len(stops) != len(printed):
        return 0
    previous = first + '-1'
    if not re.search(r'(?<![0-9-])' + re.escape(previous) + r'(?![0-9-])', table['label']):
        return 0
    rows, points = table['rows'], diagram.get('stops', [])
    offset = len(rows) - len(stops)
    if offset < 1 or len(points) != len(rows):
        return 0
    for idx, (row, point) in enumerate(zip(rows, points), start=1):
        if row[:3] != point[:3] or row[0] != idx:
            return 0
        if idx <= offset:
            if not re.match(re.escape(previous) + r'(?![0-9-])', row[1]):
                return 0
        else:
            ordinal = idx - offset
            stop = stops[ordinal - 1]
            if (stop['sequence'] != ordinal or row[1] != code + stop['addr'] or row[2] != stop['time']
                    or printed[ordinal - 1] != (stop['addr'], stop['time'], stop.get('end_time'))):
                return 0
    return offset


def matches(code, district, stops, printed, csv_by_id, tables, diagrams):
    unique = Counter(printed)
    local_keys = Counter((s['addr'], s['time'], s.get('end_time')) for s in stops)
    qualified = defaultdict(list)
    for dbid, table in tables.items():
        diagram = diagrams.get(dbid, {})
        if (table['district'] != district or table['district'] != diagram.get('district')
                or table['label'] != diagram.get('label') or table['code'] != diagram.get('code')
                or not re.search(r'(?<![0-9-])' + re.escape(code) + r'(?![0-9-])', table['label'])
                or len(table['pages']) != table['total_pages']):
            continue
        # A combined Ministry register can place its second run in another district.
        named_district = re.search(r'(?<![0-9-])' + re.escape(code) + '(' + '|'.join(DISTRICTS) + ')', table['label'])
        if named_district and named_district[1] != district:
            continue
        rows = {r[0]: r for r in table['rows']}
        plotted = {r[0]: r for r in diagram.get('stops', [])}
        if len(rows) != len(table['rows']) or len(plotted) != len(diagram.get('stops', [])):
            continue
        offset = second_trip_offset(code, table, diagram, stops, printed)
        matched = []
        for s in stops:
            seq = s['sequence']
            key = (s['addr'], s['time'], s.get('end_time'))
            raw = csv_by_id.get(s['id'])
            # A weekday schedule cannot determine the operator's public-holiday exception.
            if '遇例假日不收運' in s['addr']:
                continue
            if (not raw or raw['清運路線名稱'] != s['route'] or raw['順序'] != str(seq)
                    or (raw['清運點'], raw['預估到達時間'], raw['預估離開時間']) != key
                    or not 1 <= seq <= len(printed) or printed[seq - 1] != key or unique[key] != 1 or local_keys[key] != 1):
                continue
            source_seq = seq + offset
            m, d = rows.get(source_seq), plotted.get(source_seq)
            if (m and d and m[:3] == d[:3] and m[2] == s['time'] and m[1] in (s['addr'], code + s['addr'])
                    and m[3] and m[3] == sorted(set(m[3])) and all(1 <= day <= 7 for day in m[3])):
                visit = {'id':s['id'], 'sequence':seq, 'addr':s['addr'], 'time':s['time'],
                         'end_time':s['end_time'], 'days':m[3]}
                if offset:
                    visit['ministry_sequence'] = source_seq
                matched.append(visit)
        if matched and (not offset or len(matched) == len(stops)):
            qualified[dbid] = matched
    return qualified


def check(selected, cold, csv_file):
    snapshot = read_json(DATA / 'snapshots/keelung-stop-schedule.json')
    raw = csv_file.read_bytes()
    if sha256(raw).hexdigest() != snapshot['resources']['stops']['sha256']:
        raise ValueError('City CSV differs from the released stop snapshot')
    csv_rows = list(csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))))
    csv_by_id = {r['stopId']:r for r in csv_rows}
    if len(csv_rows) != len(csv_by_id):
        raise ValueError('Duplicate city stop ID')
    tables = read_json(DATA / 'collection-route-weekdays/keelung.json')['routes']
    diagrams = read_json(DATA / 'collection-route-diagrams/keelung.json')['routes']
    trips = defaultdict(list)
    for stop in snapshot['records']:
        trips[stop['route_id']].append(stop)
    result = []
    for file in sorted(selected.glob('*.json')):
        code = file.stem
        if not re.fullmatch(r'[0-9]+-[0-9]+', code) or not (cold / file.name).is_file():
            continue
        stops = sorted(trips[code], key=lambda s:s['sequence'])
        identities = {(s['route'], s['district']) for s in stops}
        if len(identities) != 1:
            continue
        label, district = identities.pop()
        page, direct = read_json(file), read_json(cold / file.name)
        printed = timetable(page, label)
        day = datetime.fromisoformat(page['at']).astimezone(TW).date()
        if (direct['url'] != page['url'] or timetable(direct,label) != printed
                or datetime.fromisoformat(direct['at']).astimezone(TW).date() != day):
            raise ValueError(f'Direct link does not reproduce {code}')
        found = matches(code,district,stops,printed,csv_by_id,tables,diagrams)
        if len(found) != 1:
            continue
        dbid, visits = next(iter(found.items()))
        digest = sha256(json.dumps(printed, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
        result.append(dict(route=code,label=label,district=district,url=page['url'],reviewed=day.isoformat(),
                           source_url=MINISTRY + dbid, ministry_route=tables[dbid]['code'],
                           native_stop_count=len(printed), city_timetable_sha256=digest, visits=visits))
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('selected', type=Path, help='Directory of JSON pages opened from the city directory, named <route>.json')
    parser.add_argument('cold', type=Path, help='Same links opened in fresh sessions; save {url,title,text,at} for each route')
    parser.add_argument('city_csv', type=Path)
    args = parser.parse_args()
    print(json.dumps(check(args.selected,args.cold,args.city_csv), ensure_ascii=False, indent=2))
