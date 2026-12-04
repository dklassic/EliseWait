from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from new_taipei_routes import apply_route_review, signatures


class NewTaipeiReviewTests(unittest.TestCase):
    def test_only_the_revised_line_loses_its_stop_progress(self):
        rows = [{"route_id":line, "id":line + "-1", "sequence":1, "time":"18:20", "lat":25.2,
                 "lon":121.5, "addr":"First pickup", "days":{"garbage":[1, 5]}} for line in ("208001", "208002")]
        review = {"reviewed":"2026-12-04", "route_signatures":signatures(rows, 5)}
        before = {"reviewed_weekday":5, "routes":["208001","208002"]}
        for patch in ({"time":"18:21"}, {"lat":25.3}, {"days":{"garbage":[1]}}, {"time_basis":"superseded"}):
            config = deepcopy(before)
            apply_route_review(config, [rows[1], {**rows[0], **patch}], review)
            self.assertEqual(config["routes"], ["208002"])
            self.assertEqual(config["changed_timetables"], ["208001"])
        config = deepcopy(before)
        apply_route_review(config, list(reversed(rows)) + [{**rows[0], "days":{"garbage":[2]}}], review)
        self.assertEqual(config["routes"], before["routes"])
        self.assertEqual(config["changed_timetables"], [])
