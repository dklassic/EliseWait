"""Read the district office workbook and preserve the identities of recurring pickup visits."""
from collections import defaultdict
from hashlib import sha256
import json
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile


NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def workbook_rows(file):
    with ZipFile(file) as archive:
        members = archive.infolist()
        if (len(members) > 100 or sum(i.file_size for i in members) > 12 << 20
                or any(i.file_size > 4 << 20 for i in members)):
            raise ValueError('Review district workbook with large or unexpected contents')
        worksheets = [i.filename for i in members if re.fullmatch(r'xl/worksheets/[^/]+\.xml', i.filename)]
        if worksheets != ['xl/worksheets/sheet1.xml'] or any(re.search('comments|drawings|vbaProject|externalLinks', i.filename, re.I) for i in members):
            raise ValueError('Review additional sheets, comments or embedded information in the workbook')
        texts = ET.fromstring(archive.read('xl/sharedStrings.xml')) if 'xl/sharedStrings.xml' in archive.namelist() else []
        strings = [''.join(x.itertext()) for x in texts]
        sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    for row in sheet.iter(NS + 'row'):
        cells = {}
        for cell in row.findall(NS + 'c'):
            if cell.find(NS + 'f') is not None:
                raise ValueError('Review workbook formulas before accepting computed times')
            kind = cell.get('t')
            raw = cell.findtext(NS + 'v')
            if kind == 'inlineStr':
                inline = cell.find(NS + 'is')
                raw = ''.join(inline.itertext()) if inline is not None else ''
            if raw is None:
                continue
            ref = re.fullmatch(r'([A-Z]+)\d+', cell.get('r') or '')
            if not ref or ref[1] in cells or kind not in (None, 'n', 's', 'str', 'inlineStr'):
                raise ValueError('Review an unknown or duplicate workbook cell')
            if kind == 's':
                if not raw.isdecimal() or int(raw) >= len(strings):
                    raise ValueError('Invalid district workbook string index')
                raw = strings[int(raw)]
            cells[ref[1]] = raw.strip()
        if cells:
            yield cells


def workbook_scope(rows, file):
    # The fingerprint includes every published cell except the *values* of service times.
    # In particular it includes the title, headers, row order, weekdays with service and notes.
    structure = []
    notes = []
    for i, row in enumerate(rows):
        normalized = dict(row)
        if i >= 2:
            for col in 'EFG':
                if row.get(col):
                    normalized[col] = '<scheduled>'
            if row.get('H'):
                notes.append([row.get('B'), row.get('C'), row['H']])
        structure.append(normalized)
    data = json.dumps(structure, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
    with ZipFile(file) as archive:
        sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    if any(True for _ in sheet.iter(NS + 'hyperlink')):
        raise ValueError('Review timetable hyperlinks before accepting linked service conditions')
    layout = {
        'merged_ranges': sorted(cell.get('ref') for cell in sheet.iter(NS + 'mergeCell')),
        'hidden_rows': sorted(row.get('r') for row in sheet.iter(NS + 'row') if row.get('hidden') in ('1', 'true')),
        'hidden_columns': sorted([col.get('min'), col.get('max')] for col in sheet.iter(NS + 'col') if col.get('hidden') in ('1', 'true')),
    }
    return {'scope_sha256': sha256(data).hexdigest(), 'notes': notes, 'layout': layout}


def visit_key(visit):
    return visit['village'], visit['addr'], visit['visit_kind'], tuple(visit['days']['garbage'])


def retain_ids(previous, incoming, strict=False):
    def groups(rows):
        grouped = defaultdict(list)
        seen = set()
        overlap = False
        for row in rows:
            key = visit_key(row)
            grouped[key].append(row)
            for day in key[-1]:
                contact = (key[0], key[1], day)
                overlap |= contact in seen
                seen.add(contact)
        return grouped, overlap
    old, old_overlap = groups(previous)
    new, new_overlap = groups(incoming)
    if strict and (old.keys() != new.keys() or old_overlap or new_overlap):
        raise ValueError('Review changed weekday groupings, overlapping visits or changed pickup sites')
    for key, visits in new.items():
        if len(visits) != 1 or len(old.get(key, [])) != 1:
            if strict:
                raise ValueError('Ambiguous visit identity for the district workbook')
            continue
        prior = old[key][0]
        visit = visits[0]
        if strict:
            ignored = {'id', 'time', 'previous_visits'}
            if {k: v for k, v in visit.items() if k not in ignored} != {k: v for k, v in prior.items() if k not in ignored}:
                raise ValueError('Review non-time changes to the district visit at ' + prior['addr'])
        visit['id'] = prior['id']
        history = list(prior.get('previous_visits', []))
        if (prior['time'], prior['sequence']) != (visit['time'], visit['sequence']):
            old_selection = {'sequence': prior['sequence'], 'time': prior['time']}
            if old_selection not in history:
                history.append(old_selection)
        if history:
            visit['previous_visits'] = history
