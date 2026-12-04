import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from cleanbus_routes import route_pages


class CleanbusRoutesTest(unittest.TestCase):
    def test_changed_name_source_sequence_or_duplicate_withdraws_only_that_route(self):
        review = json.loads((ROOT / "data/vehicle-reviews/cleanbus-route-pages.json").read_text())
        rows = json.loads((ROOT / "data/snapshots/nantou-reviewed-stop-schedule.json").read_text())["records"]
        current = route_pages(review, "nantou", rows)
        self.assertEqual(len(current), 2)
        selected = next(r for r in rows if r["id"] == current[0]["visits"][0])
        def remaining(changed):
            return [p["route"] for p in route_pages(review, "nantou", changed)]
        for change in ({"addr": "changed"}, {"sequence": 500}, {"source_url": "https://example.org/superseded"}):
            edition = [r | change if r["id"] == selected["id"] else r for r in rows]
            self.assertEqual(remaining(edition), [current[1]["route"]])
        self.assertEqual(remaining(rows + [selected | {"id": "another-visit-at-this-address"}]), [current[1]["route"]])

    def test_operator_ordinals_are_independent_of_ministry_checkpoints(self):
        review = json.loads((ROOT / "data/vehicle-reviews/cleanbus-route-pages.json").read_text())
        rows = json.loads((ROOT / "data/snapshots/taitung-reviewed-stop-schedule.json").read_text())["records"]
        first, second = route_pages(review, "taitung", rows)
        self.assertEqual(list(first["provider_positions"].values()), [1, 19, 22, 46])
        self.assertEqual(list(second["provider_positions"].values()), [26, 31, 35, 43, 48])
        selected = next(r for r in rows if r["id"] in second["visits"] and r["sequence"] == 6)
        for change in ({"sequence": 35}, {"route": "回KEL-3991"}, {"days": {"garbage": [5]}}):
            edition = [r | change if r["id"] == selected["id"] else r for r in rows]
            self.assertEqual(route_pages(review, "taitung", edition), [first])
        audited = next(r for r in review["routes"] if r["route"] == second["route"])
        audited["provider_positions"][selected["id"]] = 34
        self.assertEqual(route_pages(review, "taitung", rows), [first])
        audited["provider_positions"][selected["id"]] = 26
        with self.assertRaisesRegex(ValueError, "operator stop numbers"):
            route_pages(review, "taitung", rows)
