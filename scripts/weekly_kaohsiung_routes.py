"""Cross-check Kaohsiung district publications against their locally reviewed edition."""
from collections import defaultdict
from datetime import datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from urllib.parse import urljoin, urlsplit
from zipfile import BadZipFile

from taoyuan_workbook import retain_ids
from weekly_io import ROOT, TAIWAN, digest, preserve_on_error, snapshot_bytes, stamp, write


class Workbooks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = set()

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            href = dict(attrs).get('href') or ''
            if urlsplit(href).path.lower().endswith('.xlsx'):
                self.links.add(href)


def timetable_diffs(before, after):
    # A changed time changes the imported stop ID. Compare the facts for a village / stop / weekday.
    def index(rows):
        values = defaultdict(list)
        for row in rows:
            for day in row['days']['garbage']:
                values[row['village'], row['addr'], day].append((row['time'], row['visit_kind']))
        return {k: sorted(v) for k, v in values.items()}

    old, new = index(before), index(after)
    return [dict(village=key[0], stop=key[1], weekday=key[2], before=old.get(key, []), after=new.get(key, []))
            for key in sorted(old.keys() | new.keys()) if old.get(key) != new.get(key)]


def publish_workbook(registry, reviewed, parsed, new_source, changed_visits):
    snapshot_path = registry.parents[1] / 'snapshots/kaohsiung-gushan-stop-schedule.json'
    combined = json.loads(snapshot_path.read_bytes())
    if (combined['reviewed_sources'] != reviewed['sources'] or
            [r for r in combined['records'] if r.get('reviewed_source')] != reviewed['records']):
        raise ValueError('District registry and published Kaohsiung snapshot disagree; reconcile before updating')
    updated = {r['id']: r for r in parsed}
    if len(updated) != len(parsed):
        raise ValueError('Updated district timetable contains duplicate identifiers')
    sources = reviewed['sources'] | {'taoyuan-office': new_source}
    district_records = [updated.get(r['id'], r) for r in reviewed['records']]
    combined['records'] = [updated.get(r['id'], r) for r in combined['records']]
    combined['reviewed_sources'] = sources
    if changed_visits:
        checked = new_source['automatically_updated_at']
        combined['retrieved_at'] = checked
        combined['release_year'] = datetime.fromisoformat(checked).astimezone(TAIWAN).year
    with preserve_on_error([registry, snapshot_path]):
        write(registry, snapshot_bytes({'sources': sources, 'records': district_records}))
        write(snapshot_path, snapshot_bytes(combined))


def district_publications(registry, fetch):
    reviewed = json.loads(registry.read_bytes())
    by_source = defaultdict(list)
    for visit in reviewed['records']:
        by_source[visit['reviewed_source']].append(visit)
    results = {}
    importer = runpy.run_path(str(ROOT / 'scripts/import-kaohsiung-townships.py'))
    for key, edition in reviewed['sources'].items():
        records = by_source[key]
        if not records:
            results['kaohsiung-' + key] = {'status': 'failed', 'detail': 'Reviewed source has no local records.'}
            continue
        district = records[0]['district']
        result = {'url': edition['url'], 'license': edition['license_url'], 'reviewed': edition['reviewed'],
                  'count': len(records), 'district': district}
        results['kaohsiung-' + key] = result
        if key not in ('taoyuan-office', 'maolin-office'):
            result.update(status='manual_review', detail='Ministry route page; recurring directory retrieval is unverified.')
            continue
        try:
            # The district office publishes these resources itself, with a site open-data declaration.
            host = 'tauyuan.kcg.gov.tw' if key == 'taoyuan-office' else 'maolin.kcg.gov.tw'
            page = fetch(edition['url'], {host}, 2 << 20)
            with TemporaryDirectory() as work:
                folder = Path(work)
                parsed = []
                if key == 'maolin-office':
                    (folder / 'maolin.html').write_bytes(page)
                    importer['maolin'](folder, parsed, {})
                    if sorted(parsed, key=lambda r: r['id']) != sorted(records, key=lambda r: r['id']):
                        raise ValueError('Published itinerary or seasonal windows differ from the reviewed records')
                    result.update(status='unchanged', detail='The published page still contains both reviewed seasonal windows and itinerary.')
                    continue
                attachments = Workbooks()
                attachments.feed(page.decode('utf-8-sig'))
                links = sorted({urljoin(edition['url'], href) for href in attachments.links})
                if len(links) != 1 or urlsplit(links[0]).hostname != 'orgws.kcg.gov.tw':
                    result['attachments'] = links
                    raise ValueError('Review the active spreadsheet attachment on the district office notice')
                raw = fetch(links[0], {'orgws.kcg.gov.tw'}, 2 << 20)
                result.update(resource=links[0], sha256=digest(raw), previous_sha256=edition['sha256'])
                same_bytes = result['sha256'] == edition['sha256']
                if same_bytes and links[0] == edition['resource'] and 'layout' in edition.get('workbook_scope', {}):
                    result.update(status='unchanged', detail='The advertised workbook matches the accepted edition byte for byte.')
                    continue
                (folder / 'taoyuan.xlsx').write_bytes(raw)
                observed = {}
                importer['taoyuan'](folder, parsed, observed)
                delta = timetable_diffs(records, parsed)
                result.update(changed=len(delta), changes=delta, observed_count=len(parsed))
                scope = observed['taoyuan-office']['workbook_scope']
                accepted = edition.get('workbook_scope')
                if same_bytes and delta:
                    raise ValueError('The accepted bytes differ from the local district visit times')
                if scope != accepted and not same_bytes:
                    for field in ('notes', 'layout'):
                        if accepted and accepted.get(field) != scope[field]:
                            result[field] = {'before': accepted.get(field), 'after': scope[field]}
                    raise ValueError('Workbook scope changed. Review notes, places, methods, weekdays, ordering and layout.')
                retain_ids(records, parsed, strict=True)
                next_source = dict(edition, sha256=result['sha256'], resource=links[0], workbook_scope=scope)
                if not same_bytes or links[0] != edition['resource']:
                    next_source.setdefault('reviewed_sha256', edition['sha256'])
                    next_source.setdefault('reviewed_resource', edition['resource'])
                    next_source['automatically_updated_at'] = stamp()
                publish_workbook(registry, reviewed, parsed, next_source, bool(delta))
                result.update(status='changed' if not same_bytes or links[0] != edition['resource'] else 'baseline',
                              detail='Accepted district-office workbook. Existing visit IDs and previous selection times are preserved.')
        except (ValueError, KeyError, IndexError, StopIteration, BadZipFile, SyntaxError, RuntimeError) as exc:
            result.update(status='review_required', detail=str(exc) or 'Incomplete district timetable.')
        except OSError as exc:
            result.update(status='failed', detail=str(exc))
    return results
