import importlib.util
from pathlib import Path
import unittest

MODULE = Path(__file__).resolve().parents[1] / 'scripts/review-keelung-route-status.py'
spec = importlib.util.spec_from_file_location('keelung_status', MODULE)
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


class KeelungRouteStatusTest(unittest.TestCase):
    def test_morning_visit_and_similar_route_codes_cannot_qualify_an_evening_pickup(self):
        label, district, address = '3-1測試區', '測試區', '測試街1號'
        stop = dict(id='point', route=label, sequence=1, addr=address, time='18:00', end_time='18:02')
        csv = {'point': {'清運路線名稱':label, '順序':'1', '清運點':address, '預估到達時間':'18:00', '預估離開時間':'18:02'}}
        printed = [(address, '18:00', '18:02')]

        def matches(name=label, clock='18:00', material_days=(2, 4, 6), city=printed):
            source = dict(district=district, label=name, code='C99900000')
            cell = [1, '3-1' + address, clock]
            table = dict(source, rows=[cell + [list(material_days), [], []]], pages={'1':'digest'}, total_pages=1)
            diagram = dict(source, stops=[cell + ['card']])
            return review.matches('3-1', district, [stop], city, csv, {'dbid':table}, {'dbid':diagram})

        self.assertEqual(matches()['dbid'][0]['days'], [2, 4, 6])
        self.assertFalse(matches(clock='08:00'))
        self.assertFalse(matches(name='13-1測試區'))
        self.assertFalse(matches(name='3-1中正區測試街3-2測試街'))
        self.assertFalse(matches(material_days=()))
        self.assertFalse(matches(city=[(address, '18:00', '18:03')]))
        self.assertFalse(matches(city=printed + printed))
        self.assertFalse(matches(name='3-1測試區13-1跨區', city=[('測試街1號(遇例假日不收運)', '18:00', '18:02')]))
        self.assertFalse(matches(city=[('其他停靠點', '17:50', '17:52')] + printed))


    def test_wrapped_first_stop_shows_the_same_address_on_both_city_layouts(self):
        label = '34-1中正區正榮街'
        address = '東明路77巷(1.2.4.5收運遇例假日不收運)'
        url = 'https://green-cycle.klcg.gov.tw/#/routesScheduleStopsList?routeId=65fab3f3d8d36e9688b82f69&routeName=' + label
        for previous in (label, '中心區域定位點'):
            body = '\n'.join([label, '更新頻率:30 秒', previous, '原訂班表時間： 17:20 ~ 17:25', address, '已清運'])
            self.assertEqual(review.timetable(dict(title='清運路線/時刻表', url=url, text=body), label),
                             [(address, '17:20', '17:25')])
