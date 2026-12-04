"""Build the Ministry route directory from a locally saved edition of its public index."""
import argparse
from datetime import date
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import tomllib
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
CATALOG = 'https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=ROUTE'
COLUMNS = ['縣市別', '鄉鎮市區', '清運方式', '清運路線序號', '清運路線名稱']


class DirectoryPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows = []
        self.cell = None
        self.row = []
        self.record_id = None
        self.active = False
        self.current = self.last = self.headers = 0

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        if tag == 'tr':
            self.row, self.record_id = [], None
        elif tag in ('td', 'th'):
            self.cell = []
        elif tag == 'li':
            self.active = 'active' in (attr.get('class') or '').split()
        elif tag == 'a':
            link = urlsplit(attr.get('href') or '')
            params = parse_qs(link.query)
            if self.cell is not None and params.get('ddsPageID') == ['LINEINFO']:
                ids = params.get('dbid', [])
                if (link.path != '/dispPageBox/trans.aspx' or link.scheme or link.netloc or self.record_id
                        or len(ids) != 1 or not re.fullmatch(r'[0-9]+', ids[0])):
                    raise ValueError('Unrecognized Ministry timetable link')
                self.record_id = ids[0]
            if 'page-link' in (attr.get('class') or '').split() and params.get('ddsPageID') == ['ROUTE']:
                target = int(params['p'][0])
                self.last = max(target, self.last)
                if self.active:
                    self.current = target

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
        elif tag == 'li':
            self.active = False
        elif tag == 'tr' and self.row:
            if self.row == COLUMNS:
                self.headers += 1
            elif self.record_id and len(self.row) == len(COLUMNS):
                self.rows.append([*self.row, self.record_id])
            else:
                raise ValueError(f'Unexpected directory row: {self.row}')


def import_pages(directory):
    area_ids = {a['name_zh']: a['id'] for a in tomllib.loads((ROOT / 'data/areas.toml').read_text())['area']}
    seen, areas, pages = set(), {}, []
    number, last, edition = 1, None, None
    while last is None or number <= last:
        original = (directory / f'{number}.html').read_bytes()
        html = original.decode('utf-8-sig')
        page = DirectoryPage()
        page.feed(html)
        stamp = re.search(r'資料更新日期[：:]\s*(\d+)年(\d+)月(\d+)日', html)
        if not stamp:
            raise ValueError(f'Page {number} has no publication date')
        year, month, day = map(int, stamp.groups())
        published = date(year + 1911, month, day).isoformat()
        if number == 1:
            last, edition = page.last, published
        if (last != page.last or edition != published or page.current != number or page.headers != 1
                or not 1 <= len(page.rows) <= 100 or (number < last and len(page.rows) != 100)):
            raise ValueError(f'Incomplete or mixed directory edition on page {number}')
        for city, district, method, code, name, dbid in page.rows:
            if not district or not method or not code or dbid in seen:
                raise ValueError(f'Missing or repeated entry on page {number}: {dbid}')
            seen.add(dbid)
            area = area_ids[city.replace('台', '臺')]
            areas.setdefault(area, []).append([district, method, code, name, dbid])
        pages.append({'page': number, 'entries': len(page.rows), 'sha256': sha256(original).hexdigest()})
        number += 1
    if set(areas) != set(area_ids.values()):
        raise ValueError('Review changes in the set of municipal areas')
    return {'published': edition, 'source': CATALOG, 'pages': pages, 'areas': areas}


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('pages', type=Path, help='Directory of original numbered HTML pages (1.html, 2.html, …)')
    cli.add_argument('--output', type=Path, default=ROOT / 'data/collection-route-directory.json')
    args = cli.parse_args()
    result = import_pages(args.pages)
    # Keep each published row together so future editions have readable diffs.
    area_blocks = []
    for area, rows in result.pop('areas').items():
        lines = [json.dumps(row, ensure_ascii=False) for row in rows]
        area_blocks.append(f'    "{area}": [\n      ' + ',\n      '.join(lines) + '\n    ]')
    metadata = json.dumps(result, ensure_ascii=False, indent=2)
    args.output.write_text(metadata[:-2] + ',\n  "areas": {\n' + ',\n'.join(area_blocks) + '\n  }\n}\n')
    print(sum(page['entries'] for page in result['pages']), 'published route entries in', len(area_blocks), 'areas')
