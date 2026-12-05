import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from item_identity_history import reconcile_identities


def item(ident, name):
    return {"schema_version": 1, "id": ident, "names": {"zh-Hant-TW": name, "en": "Example"},
            "aliases": {"zh-Hant-TW": [], "en": []}, "common_typos": {"zh-Hant-TW": [], "en": []},
            "tags": ["household-goods"]}


class SharedItemHistoryTests(unittest.TestCase):
    def test_withdrawal_keeps_bookmark_without_carrying_over_city_directions(self):
        base, added = item("shared", "共用物品"), item("municipal-example", "新增品項")
        added["materials"] = ["wood"]
        active, first, _ = reconcile_identities([base, added], {"shared"}, {}, {})
        self.assertEqual([r["id"] for r in active], ["municipal-example", "shared"])
        active, second, changes = reconcile_identities([base], {"shared"}, {}, first)
        self.assertEqual(active[0], added)
        self.assertEqual(first, second)
        self.assertEqual(changes["retained_after_withdrawal"], [added["id"]])
        self.assertEqual(set(second["items"][added["id"]]), {"names", "aliases", "tags", "materials"})

    def test_reviewed_merge_and_subsequent_refresh_preserve_old_links(self):
        old, current = item("old-lamp", "舊燈名"), item("desk-lamp", "檯燈")
        _, first, _ = reconcile_identities([old], set(), {"earlier-lamp": "old-lamp"}, {})
        _, second, _ = reconcile_identities([current], set(), {"old-lamp": "desk-lamp"}, first)
        self.assertEqual(second["redirects"], {"earlier-lamp": "desk-lamp", "old-lamp": "desk-lamp"})
        self.assertEqual(set(second["items"]), {"desk-lamp"})
        _, again, changes = reconcile_identities([current], set(), {}, second)
        self.assertEqual(again, second)
        self.assertTrue(all(not rows for rows in changes.values()))

    def test_provisional_bookmarks_require_a_previously_published_identity(self):
        label = "ntpc-pending-example"
        final = item("lamp", "檯燈")
        redirect = {label: "lamp"}
        _, fresh, _ = reconcile_identities([final], set(), redirect, {})
        self.assertEqual(fresh["redirects"], {})
        _, prior, _ = reconcile_identities([item(label, "檯燈")], set(), {}, {})
        _, reviewed, _ = reconcile_identities([final], set(), redirect, prior)
        self.assertEqual(reviewed["redirects"], redirect)

    def test_invalid_redirect_fails_before_a_refresh_can_replace_history(self):
        for redirects in ({"a": "b", "b": "a"}, {"a": "typo"}):
            with self.assertRaises(ValueError):
                reconcile_identities([], set(), redirects, {})
