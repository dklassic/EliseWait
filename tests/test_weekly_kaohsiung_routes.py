from io import BytesIO
import json
import runpy
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from weekly_kaohsiung_routes import district_publications
from weekly_io import write


def workbook(clock, friday='07:00', note='Original note'):
    ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    strings = ET.Element('sst', xmlns=ns)
    sheet = ET.Element('worksheet', xmlns=ns)
    for sequence, cells in enumerate([{'B': '高雄市桃源區清潔隊垃圾車、資源回收車清運時間表'},
            dict(zip('ABCDEFGH', ['行政區', '里別', '清運點', '清運方式', '週一最早抵達', '週三最早抵達', '週五最早抵達', '備註'])),
            {'A': '桃源區', 'B': 'Village', 'C': 'Stop', 'D': '定點', 'E': clock, 'G': friday, 'H': note}], 1):
        row = ET.SubElement(sheet, 'row')
        for col, text in cells.items():
            value = len(strings)
            ET.SubElement(ET.SubElement(strings, 'si'), 't').text = text
            ET.SubElement(ET.SubElement(row, 'c', r=f'{col}{sequence}', t='s'), 'v').text = str(value)
    output = BytesIO()
    with ZipFile(output, 'w') as archive:
        archive.writestr('xl/sharedStrings.xml', ET.tostring(strings, encoding='utf-8'))
        archive.writestr('xl/worksheets/sheet1.xml', ET.tostring(sheet, encoding='utf-8'))
    return output.getvalue()


class DistrictTimetableTest(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(tmp) / 'data/reviewed-stops/kaohsiung.json'
        self.path.parent.mkdir(parents=True)
        self.source = runpy.run_path(str(ROOT / 'scripts/import-kaohsiung-townships.py'))
        self.notice = self.source['TAOYUAN']
        self.file = 'https://orgws.kcg.gov.tw/current.xlsx'
        folder = Path(tmp)
        (folder / 'taoyuan.xlsx').write_bytes(workbook('07:00'))
        rows, sources = [], {}
        self.source['taoyuan'](folder, rows, sources)
        sources['taoyuan-office'].update(reviewed='2026-12-04', count=1)
        rows[0]['id'] = 'old-reviewed-id'
        self.path.write_text(json.dumps({'sources': sources, 'records': rows}))
        self.snapshot = self.path.parents[1] / 'snapshots/kaohsiung-gushan-stop-schedule.json'
        self.snapshot.parent.mkdir()
        self.snapshot.write_text(json.dumps({'reviewed_sources': sources, 'records': [*rows, {'id': 'other-city'}]}))

    def apply(self, data):
        def fetch(url, hosts, limit):
            if url == self.notice:
                return f'<a href="{self.file}">Download</a>'.encode()
            self.assertEqual(hosts, {'orgws.kcg.gov.tw'})
            return data
        return district_publications(self.path, fetch)['kaohsiung-taoyuan-office']

    def test_unambiguous_changes_retain_saved_links_and_atomic_snapshots(self):
        data = workbook('07:10', '07:10')
        result = self.apply(data)
        self.assertEqual(result['status'], 'changed')
        self.assertEqual(result['changed'], 2)
        prior_hash = result['previous_sha256']
        self.assertEqual(self.apply(data)['status'], 'unchanged')
        self.assertEqual(self.apply(workbook('07:20', '07:20'))['status'], 'changed')
        draft = json.loads(self.path.read_text()); published = json.loads(self.snapshot.read_text())
        self.assertEqual(draft['records'], published['records'][:1]); self.assertEqual(published['records'][1], {'id': 'other-city'})
        self.assertEqual(draft['sources'], published['reviewed_sources'])
        visit = draft['records'][0]; self.assertEqual(visit['id'], 'old-reviewed-id'); self.assertEqual(visit['time'], '07:20')
        self.assertEqual([v['time'] for v in visit['previous_visits']], ['07:00','07:10'])
        office = draft['sources']['taoyuan-office']; self.assertEqual(office['reviewed'], '2026-12-04')
        self.assertEqual(office['reviewed_sha256'], prior_hash); self.assertEqual(office['resource'], self.file)
        self.assertIn('automatically_updated_at', office)

    def test_note_change_requires_review(self):
        before = self.path.read_bytes()
        result = self.apply(workbook('07:15', '07:15', 'Holiday service only'))
        self.assertEqual(result['status'], 'review_required')
        self.assertIn('Holiday service only', result['notes']['after'][0])
        self.assertEqual(self.path.read_bytes(), before)

    def test_snapshot_write_failure_restores_original_registry(self):
        prior = self.path.read_bytes(); prior_snapshot = self.snapshot.read_bytes()
        def fail_snapshot(path, content):
            if path == self.snapshot:
                raise OSError('Unable to save combined timetable')
            write(path, content)
        with patch('weekly_kaohsiung_routes.write', side_effect=fail_snapshot):
            result = self.apply(workbook('07:10', '07:10'))
        self.assertEqual(result['status'], 'failed'); self.assertEqual(self.path.read_bytes(), prior)
        self.assertEqual(self.snapshot.read_bytes(), prior_snapshot)

    def test_revised_workbook_reports_only_the_changed_service_day(self):
        def fetch(url, hosts, limit):
            if url == self.notice:
                return f'<a href="{self.file}">Download</a>'.encode()
            self.assertEqual(hosts, {'orgws.kcg.gov.tw'})
            return workbook('07:15')
        unchanged = self.path.read_bytes()
        result = district_publications(self.path, fetch)['kaohsiung-taoyuan-office']
        self.assertEqual(result['status'], 'review_required')
        self.assertEqual(result['changes'], [{'village': 'Village', 'stop': 'Stop', 'weekday': 1,
                                             'before': [('07:00', 'fixed')], 'after': [('07:15', 'fixed')]}])
        self.assertEqual(self.path.read_bytes(), unchanged)

    def test_foreign_attachment_remains_pending_without_downloading_it(self):
        def fetch(url, hosts, limit):
            self.assertEqual(url, self.notice)
            return b'<a href="https://example.com/timetable.xlsx">Download</a>'
        result = district_publications(self.path, fetch)['kaohsiung-taoyuan-office']
        self.assertEqual(result['status'], 'review_required')
        self.assertEqual(result['attachments'], ['https://example.com/timetable.xlsx'])


if __name__ == '__main__':
    unittest.main()
