"""Refresh the county's three licensed Penghu timetables and reconcile reviewed visits."""

import argparse
import csv
import fcntl
import io
import json
from pathlib import Path
import re
import sys
import tomllib
from urllib.parse import urlsplit

from penghu_timetables import BAISHA, DISTRICTS, MAGONG, XIYU, reconcile_county_windows
from weekly_csv import check_replacement, fetch_csv, observed_at
from weekly_io import ROOT, download, json_bytes, preserve_on_error, read_json, snapshot_bytes, stamp, write
from weekly_kaohsiung_routes import district_publications

SNAPSHOT = 'penghu-reviewed-stop-schedule'
HEADERS = {
    MAGONG: ('路線', '編號', '清運地點', '清運時間開始', '清運時間結束'),
    XIYU: ('路線', '清運區', '清運站', '清運時間-開始-', '清運時間-結束-', '資源回收車收運時間', '備註'),
    BAISHA: ('編號', '路線', '站', '清運地點', '清運時間'),
}
KEYS = {MAGONG: ('路線', '編號'), XIYU: ('路線', '清運區', '清運站'), BAISHA: ('編號',)}
# Supplemental publications for local review. These offices have not documented a bulk route feed.
LOCAL_PUBLICATIONS = {
    'miaoli-reviewed-stop-schedule': [{
        'publisher': '竹南鎮公所', 'title': 'Twelve evening routes and eight fixed sites', 'valid_through': '2026-12-31',
        'url': 'https://www.chunan.gov.tw/News_Content.aspx?n=5433&s=814502',
    }],
    'pingtung-reviewed-stop-schedule': [{
        'publisher': '屏東市公所', 'title': 'Village route PDFs and daytime fixed sites',
        'url': 'https://www.ptcg.gov.tw/Content_List.aspx?n=D970F358E3F8C0FC',
    }],
}
TIME = re.compile(r'(?:[01]\d|2[0-3]):[0-5]\d(?::00)?')


class ReviewRequired(ValueError):
    """The publication needs a human decision before replacing accepted data."""


def parse_csv(dataset, raw):
    reader = csv.DictReader(io.StringIO(raw.decode('utf-8-sig'), newline=''), strict=True)
    if reader.fieldnames is None or set(reader.fieldnames) != set(HEADERS[dataset]) or len(reader.fieldnames) != len(HEADERS[dataset]):
        raise ReviewRequired(f'County CSV columns changed to {reader.fieldnames}')
    rows = {}
    for line, row in enumerate(reader, start=2):
        if None in row or None in row.values():
            raise ValueError(f'Wrong field count at row {line}')
        for field, value in row.items():
            if not value.strip() and field not in ('備註', '清運時間結束'):
                raise ValueError(f'Empty {field} on row {line}')
            if value and field.startswith('清運時間') and not TIME.fullmatch(value):
                raise ValueError(f'Invalid {field} on row {line}: {value}')
        key = tuple(row[field] for field in KEYS[dataset])
        if key in rows:
            raise ReviewRequired(f'Ambiguous county identity at row {line}: {key}')
        rows[key] = row
    if not rows:
        raise ValueError('Publisher returned an empty timetable')
    return rows


def changes(previous, current):
    fields = []
    for key in sorted(previous.keys() & current.keys()):
        delta = {k: {'from': value, 'to': current[key][k]} for k, value in previous[key].items() if value != current[key][k]}
        if delta:
            fields.append({'key': key, 'fields': delta})
    return {'added': [current[k] for k in sorted(current.keys() - previous.keys())],
            'removed': [previous[k] for k in sorted(previous.keys() - current.keys())], 'changed': fields}


def publisher_release(dataset, fetch, prefer_mirror=False):
    catalog = f'https://data.gov.tw/dataset/{dataset}'
    response = json.loads(fetch(f'https://data.gov.tw/api/v2/rest/dataset/{dataset}', {'data.gov.tw'}, 2 << 20))
    meta = response.get('result') or {}
    if (response.get('success') is not True or str(meta.get('datasetId')) != dataset
            or meta.get('publisherOID') != '2.16.886.101.90023.20002' or meta.get('license') != '1'):
        raise ReviewRequired(f'Confirm the publisher, dataset identity and OGDL license at {catalog}')
    releases = [r for r in meta.get('distribution', []) if r.get('resourceFormat', '').upper() == 'CSV']
    if len(releases) != 1:
        raise ReviewRequired(f'Expected one county CSV, found {len(releases)} at {catalog}')
    url = releases[0]['resourceDownloadUrl']
    parts = urlsplit(url)
    if parts.scheme != 'https' or parts.netloc != 'opendata.penghu.gov.tw' or not parts.path.startswith('/dataset/'):
        raise ReviewRequired(f'County CSV moved outside its official download location: {url}')
    raw, transport = fetch_csv(meta, releases[0], {'opendata.penghu.gov.tw'}, 2 << 20, fetch, prefer_mirror=prefer_mirror)
    evidence = {'catalog': catalog, 'resource': url,
                'publisher': '澎湖縣政府', 'license': 'https://data.gov.tw/license', 'catalog_modified': meta.get('modifiedDate')}
    return raw, evidence, transport


def refresh(root, report, fetch=download):
    directory = root / 'data/stop-windows/penghu-county'
    evidence_path = directory / 'editions.json'
    editions = read_json(evidence_path, {})
    index = json.loads((root / 'data/stop-windows/penghu.json').read_text())
    registry = tomllib.loads((root / 'data/sources.toml').read_text())
    snapshot_path = root / f'data/snapshots/{SNAPSHOT}.json'
    snapshot = json.loads(snapshot_path.read_text())
    results = {}
    failed = False
    for source in registry['source']:
        if source['weekly'] == 'manual_snapshot':
            results[source['id']] = {'status': 'manual_review', 'routes': len(source['resources']),
                                    'catalog': source['catalog'], 'detail': registry['access'][source['access']]['scope']}
            if source['id'] in LOCAL_PUBLICATIONS:
                results[source['id']]['local_publications_for_review'] = LOCAL_PUBLICATIONS[source['id']]
    prefer_mirror = False
    for dataset, district in DISTRICTS.items():
        source = f'penghu-county-{dataset}'
        detail = {'district': district, 'catalog': f'https://data.gov.tw/dataset/{dataset}'}
        try:
            path = directory / (dataset + '.csv')
            previous = parse_csv(dataset, path.read_bytes())
            raw, evidence, transport = publisher_release(dataset, fetch, prefer_mirror)
            prefer_mirror = "quality_checked" in transport
            current = parse_csv(dataset, raw)
            delta = changes(previous, current)
            detail.update({key: len(value) for key, value in delta.items()})
            detail.update(count=len(current), changes=delta, resource=evidence['resource'], transport=transport, sha256=transport['sha256'])
            if len(current) < len(previous) * .8:
                raise ReviewRequired('County release lost over 20% of rows; review the proposed removals')
            # Work on a copy so a bad crosswalk cannot publish half of a district.
            visits = [r.copy() for r in snapshot['records']]
            updated = reconcile_county_windows(dataset, current.values(), visits, index)
            prior = editions.get(dataset, {})
            accepted = prior.get('catalog_modified')
            if accepted and evidence['catalog_modified'] < accepted:
                raise ReviewRequired('County catalogue predates the accepted release')
            same_content = not any(delta.values())
            if same_content and prior.get('resource') == evidence['resource'] and 'sha256' in prior:
                evidence = prior | evidence
            else:
                check_replacement(transport, prior.get('observed_at'))
                evidence.update(sha256=transport['sha256'], observed_at=observed_at(transport))
                if 'quality_checked' in transport:
                    evidence['retrieved_from'] = transport['url']
            detail.update(status='changed' if evidence != prior or not same_content or updated else 'unchanged',
                          visit_changes=updated, detail='County rows compared with the last accepted edition. ' +
                          ('Baisha has conflicting and seasonal timetables; county changes require a route review.' if dataset == BAISHA
                           else 'Only independently corroborated fields on reviewed Ministry visits are updated.'))
            # Store LF and UTF-8 consistently in Git, while retaining the publisher byte hash separately.
            canonical = raw.decode('utf-8-sig').replace('\r\n', '\n').replace('\r', '\n').encode()
            next_editions = editions | {dataset: evidence}
            paths = [path, evidence_path]
            if updated:
                paths.append(snapshot_path)
            with preserve_on_error(paths):
                if not same_content:
                    write(path, canonical)
                write(evidence_path, json_bytes(next_editions))
                if updated:
                    # The Ministry import date still describes the reviewed Ministry pages.
                    write(snapshot_path, snapshot_bytes(dict(snapshot, records=visits)))
            editions = next_editions
            snapshot['records'] = visits
        except ReviewRequired as error:
            detail.update(status='review_required', detail=str(error))
            failed = True
        except (OSError, ValueError, KeyError, TypeError, csv.Error) as error:
            detail.update(status='failed', detail=str(error))
            failed = True
        results[source] = detail
    try:
        districts = district_publications(root / 'data/reviewed-stops/kaohsiung.json', fetch)
    except (OSError, ValueError, KeyError, TypeError) as error:
        districts = {'kaohsiung-district-timetables': {'status': 'failed', 'detail': str(error)}}
    results.update(districts)
    failed = failed or any(r['status'] in ('failed', 'review_required') for r in districts.values())
    write(report, json_bytes({'checked_at': stamp(), 'sources': results}))
    return not failed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, required=True)
    args = parser.parse_args()
    (ROOT / 'target').mkdir(exist_ok=True)
    with (ROOT / 'target/weekly-refresh.lock').open('a') as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        return 0 if refresh(ROOT, args.report) else 1


if __name__ == '__main__':
    sys.exit(main())
