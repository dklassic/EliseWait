import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from weekly_publication import validate_base


class PublicationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.checkout = Path(directory.name) / "checkout"
        self.checkout.mkdir()
        self.patch = self.checkout.parent / "proposal.patch"
        self.git("init", "-q")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.org")
        self.write("data/snapshots/example.json", "old\n")
        self.write("data/sources.toml", "reviewed\n")
        self.write("scripts/weekly_update.py", """from pathlib import Path
import sys
if sys.argv[1:] != ["validate"]:
    sys.exit(1)
if Path("data/snapshots/example.json").read_text() != "proposal\\n":
    sys.exit(2)
if Path("data/stop-estimate-reviews/kaohsiung.json").read_text() != "compatible\\n":
    sys.exit(3)
""")
        self.original = self.commit()
        self.write("data/snapshots/example.json", "proposal\n")
        self.patch.write_bytes(self.git("diff", "--binary", "--full-index"))
        self.git("restore", ".")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.checkout)

    def write(self, name, value):
        path = self.checkout / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(value)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "test revision")
        return self.git("rev-parse", "HEAD").decode().strip()

    def test_updated_estimates_are_validated_alongside_original_patch(self):
        for name in ("data/stop-estimate-reviews/kaohsiung.json", "docs/kaohsiung-city-estimate-review.md",
                     "data/truck-coverage-evidence.json", "scripts/review-kaohsiung-service.mjs",
                     "scripts/review-kaohsiung-city-estimates.mjs", "tests/kaohsiung-city-estimate-review.test.mjs"):
            self.write(name, "compatible\n")
        head = self.commit()
        validate_base(self.checkout, self.original, head, self.patch)
        self.assertEqual(self.git("rev-parse", "HEAD").decode().strip(), head)
        self.assertEqual(self.git("diff", "--cached", "--name-only"), b"data/snapshots/example.json\n")
        self.assertEqual(self.git("rev-parse", "HEAD^").decode().strip(), self.original)

    def test_incompatible_estimates_fail_merged_validation(self):
        self.write("data/stop-estimate-reviews/kaohsiung.json", "stale\n")
        head = self.commit()
        with self.assertRaises(subprocess.CalledProcessError) as error:
            validate_base(self.checkout, self.original, head, self.patch)
        self.assertEqual(error.exception.returncode, 3)

    def test_protected_sources_data_and_renames_require_a_new_run(self):
        for name in ("data/sources.toml", "data/snapshots/example.json", "scripts/weekly_update.py", "unknown"):
            with self.subTest(name=name):
                self.write(name, "concurrent\n")
                head = self.commit()
                with self.assertRaisesRegex(ValueError, "protected paths"):
                    validate_base(self.checkout, self.original, head, self.patch)
                self.assertEqual(self.git("diff", "--cached"), b"")
                self.git("reset", "--hard", self.original)
        (self.checkout / "docs").mkdir()
        self.git("mv", "data/sources.toml", "docs/disguised.md")
        head = self.commit()
        with self.assertRaisesRegex(ValueError, "data/sources.toml"):
            validate_base(self.checkout, self.original, head, self.patch)

    def test_rewritten_default_branch_is_rejected_even_if_tree_matches(self):
        tree = self.git("rev-parse", "HEAD^{tree}").decode().strip()
        replacement = self.git("commit-tree", tree, "-m", "replacement root").decode().strip()
        self.git("reset", "--hard", replacement)
        with self.assertRaises(subprocess.CalledProcessError):
            validate_base(self.checkout, self.original, replacement, self.patch)
