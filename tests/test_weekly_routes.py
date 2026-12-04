"""Run with python3 -m unittest discover -s tests -p test_weekly_routes.py."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import weekly_routes as weekly
from penghu_timetables import MAGONG, XIYU
from weekly_io import TAIWAN


class CountyTimetableTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.directory = self.root / 'data/stop-windows/penghu-county'
        self.directory.mkdir(parents=True)
        districts = self.root / 'data/reviewed-stops/kaohsiung.json'
        districts.parent.mkdir()
        districts.write_text(json.dumps({'sources': {}, 'records': []}))
        (self.root / 'data/sources.toml').write_text('[access.ministry]\nscope="Offline page review"\n[[source]]\n'
                                                    'id="example"\nweekly="manual_snapshot"\naccess="ministry"\n'
                                                    'catalog="https://example.tw"\nresources={line="https://example.tw/line"}\n')
        self.editions = {}
        self.resources = {}
        self.rows = {
            MAGONG: '路線,編號,清運地點,清運時間開始,清運時間結束\n1,1,Temple,17:40:00,17:53:00\n',
            XIYU: '路線,清運區,清運站,清運時間-開始-,清運時間-結束-,資源回收車收運時間,備註\n北部車,大池,Stop,17:00:00,17:02:00,一、四,\n',
            '157219': '編號,路線,站,清運地點,清運時間\n' + ''.join(f'{i},1,1,Stop{i},17:00:00\n' for i in range(1, 164)),
        }
        for dataset, rows in self.rows.items():
            self.editions[dataset] = {'catalog': f'https://data.gov.tw/dataset/{dataset}', 'catalog_modified': '2026-12-01',
                                      'resource': f'https://opendata.penghu.gov.tw/dataset/{dataset}/example.csv'}
            (self.directory / (dataset + '.csv')).write_text(rows)
            self.resources[dataset] = rows.encode()
        (self.directory / 'editions.json').write_text(json.dumps(self.editions))
        local = {'sources': {}, 'routes': {}}
        visits = []
        for dataset, route_id, route, addr, visit_id, start, end in (
                (MAGONG, 'mg', '路線1車', 'Temple', 'mg-visit', '17:40', '17:45'),
                (XIYU, 'xy', '北區', '大池村Stop', 'xy-visit', '17:00', '17:02')):
            district = weekly.DISTRICTS[dataset]
            town = {'timetable': f'https://example.tw/{route_id}', 'dataset': self.editions[dataset]['catalog']}
            local['sources'][district] = town
            local['routes'][route_id] = [[visit_id, start, 1, start, end, dataset == XIYU]]
            row = dict(id=visit_id, route_id=route_id, route=route, sequence=1, district=district, addr=addr,
                       time=start, end_time=end, window_source_url=town['timetable'], days={'garbage': [1, 3]})
            if dataset == XIYU:
                row['window_dataset_url'] = town['dataset']
            visits.append(row)
        (self.root / 'data/stop-windows/penghu.json').write_text(json.dumps(local))
        snapshot = self.root / f'data/snapshots/{weekly.SNAPSHOT}.json'
        snapshot.parent.mkdir()
        snapshot.write_text(json.dumps({'records': visits, 'retrieved_at': '2026-12-02T00:00:00Z'}))
        self.report = self.root / 'result.json'
        self.unavailable = set()

    def fetch(self, url, hosts, limit):
        if 'data.gov.tw' in hosts:
            dataset = url.rsplit('/', 1)[1]
            if dataset in self.unavailable:
                raise OSError('unavailable')
            meta = {'datasetId': dataset, 'license': '1', 'publisherOID': '2.16.886.101.90023.20002',
                    'modifiedDate': self.editions[dataset]['catalog_modified'],
                    'distribution': [{'resourceDownloadUrl': self.editions[dataset]['resource'], 'resourceFormat': 'CSV'}]}
            return json.dumps({'success': True, 'result': meta}).encode()
        return next(self.resources[d] for d, entry in self.editions.items() if entry['resource'] == url)

    def run_refresh(self):
        ok = weekly.refresh(self.root, self.report, self.fetch)
        return ok, json.loads(self.report.read_bytes())['sources']

    def visit(self, visit_id):
        snapshot = json.loads((self.root / f'data/snapshots/{weekly.SNAPSHOT}.json').read_bytes())
        return next(row for row in snapshot['records'] if row['id'] == visit_id)

    def test_independent_failures_and_source_precedence(self):
        self.unavailable.add('157219')
        temple = 'mg-visit'
        xiyu = 'xy-visit'
        old_xiyu = self.visit(xiyu)
        self.resources[XIYU] = self.resources[XIYU].replace('17:00:00,17:02:00'.encode(), b'17:00:00,17:09:00', 1)
        self.resources[MAGONG] = self.resources[MAGONG].replace(b'17:40:00,17:53:00', b'17:40:00,17:45:00', 1)
        ok, sources = self.run_refresh()
        self.assertFalse(ok)
        self.assertEqual(sources['penghu-county-157219']['status'], 'failed')
        self.assertEqual(sources['penghu-county-113112']['changes']['changed'][0]['fields']['清運時間-結束-']['to'], '17:09:00')
        self.assertEqual(self.visit(temple)['window_dataset_url'], self.editions[MAGONG]['catalog'])
        self.assertEqual(self.visit(xiyu), {k: v for k, v in old_xiyu.items() if k not in ('end_time','window_source_url','window_dataset_url')})
        self.resources[XIYU] = self.rows[XIYU].encode()
        self.unavailable.clear()
        ok, sources = self.run_refresh()
        self.assertTrue(ok)
        self.assertEqual(self.visit(xiyu), old_xiyu)
        ok, sources = self.run_refresh()
        self.assertTrue(ok)
        self.assertEqual(sources['penghu-county-113112']['status'], 'unchanged')
        self.assertEqual(sources['penghu-county-113083']['status'], 'unchanged')

    def test_mirror_preserves_accepted_county_file_and_reports_actual_transport(self):
        now = datetime.now(TAIWAN)
        for item in self.editions.values():
            item['catalog_modified'] = (now - timedelta(days=5)).strftime('%Y-%m-%d %H:%M:%S')
        evidence_path = self.directory / 'editions.json'
        evidence_path.write_text(json.dumps(self.editions))
        self.assertTrue(self.run_refresh()[0])
        original = evidence_path.read_bytes()
        original_file = (self.directory / (MAGONG + '.csv')).read_bytes()
        calls = []
        def unavailable(url, hosts, limit):
            calls.append(url)
            if hosts == {'opendata.penghu.gov.tw'}:
                raise TimeoutError()
            if hosts == {'quality.data.gov.tw'}:
                dataset = url.split('nid=')[1].split('&')[0]
                return b'\xef\xbb\xbf' + self.resources[dataset].replace(b'\n', b'\r\n')
            raw = self.fetch(url, hosts, limit)
            if hosts == {'data.gov.tw'}:
                response = json.loads(raw)
                entry = response['result']['distribution'][0]
                entry['resourceQualityCheckTime'] = (now - timedelta(days=1)).strftime('%Y-%m-%d %H:%M:%S')
                return json.dumps(response).encode()
            return raw
        self.assertTrue(weekly.refresh(self.root, self.report, unavailable))
        sources = json.loads(self.report.read_bytes())['sources']
        for dataset in self.resources:
            item = sources['penghu-county-' + dataset]
            self.assertEqual(item['status'], 'unchanged')
            self.assertIn('quality.data.gov.tw', item['transport']['url'])
        self.assertEqual(len([u for u in calls if u.startswith('https://opendata.penghu.gov.tw')]), 1)
        self.assertEqual(evidence_path.read_bytes(), original)
        self.assertEqual((self.directory / (MAGONG + '.csv')).read_bytes(), original_file)

    def test_ambiguous_county_names_never_corroborate_a_visit(self):
        rows = self.rows[MAGONG].replace('17:53:00', '17:45:00')
        self.resources[MAGONG] = (rows + '1,2,Temple,17:40:00,17:45:00\n').encode()
        ok, _ = self.run_refresh()
        self.assertTrue(ok)
        temple = self.visit('mg-visit')
        self.assertNotIn('window_dataset_url', temple)
        self.assertEqual(temple['end_time'], '17:45')

    def test_changed_license_does_not_fetch_or_replace_the_csv(self):
        def restricted(url, hosts, limit):
            if 'data.gov.tw' in hosts and url.endswith('/113083'):
                envelope = json.loads(self.fetch(url, hosts, limit))
                envelope['result']['license'] = 'other'
                return json.dumps(envelope).encode()
            self.assertNotEqual(url, self.editions[MAGONG]['resource'])
            return self.fetch(url, hosts, limit)
        before = (self.directory / (MAGONG + '.csv')).read_bytes()
        ok = weekly.refresh(self.root, self.report, restricted)
        self.assertFalse(ok)
        self.assertEqual((self.directory / (MAGONG + '.csv')).read_bytes(), before)
        self.assertEqual(json.loads(self.report.read_bytes())['sources']['penghu-county-113083']['status'], 'review_required')

    def test_report_small_row_changes_and_quarantine_truncated_release(self):
        dataset = '157219'
        lines = self.resources[dataset].splitlines(keepends=True)
        self.resources[dataset] = b''.join(lines[:-1]) + lines[-1].replace(b'163,', b'180,')
        ok, sources = self.run_refresh()
        self.assertTrue(ok)
        self.assertEqual(sources['penghu-county-157219']['added'], 1)
        self.assertEqual(sources['penghu-county-157219']['removed'], 1)
        self.assertEqual(sources['example']['status'], 'manual_review')
        current = (self.directory / '157219.csv').read_bytes()
        self.resources[dataset] = b''.join(lines[:20])
        ok, sources = self.run_refresh()
        self.assertFalse(ok)
        self.assertEqual(sources['penghu-county-157219']['status'], 'review_required')
        self.assertEqual((self.directory / '157219.csv').read_bytes(), current)


if __name__ == '__main__':
    unittest.main()
