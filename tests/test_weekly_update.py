"""Exercise the artifact produced by a partial weekly run in a clean Git checkout."""
from contextlib import ExitStack, redirect_stdout
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import weekly_update as weekly


def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], stderr=subprocess.STDOUT)


class ProposalTest(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        work = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.root = work / 'source'
        self.root.mkdir()
        self.target = self.root / 'target'
        self.target.mkdir()
        self.checkout = work / 'proposal-job'
        git(self.root, 'init', '-q')
        # Seed every published path so this miniature repository has the production layout.
        for path in weekly.PROPOSAL:
            rel = Path(path)
            file = self.root / (rel if rel.suffix else rel / '.keep')
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(b'baseline\n')
        (self.root / '.gitignore').write_text('target/\n')
        self.excluded = self.root / 'README.md'
        self.excluded.write_text('unchanged\n')
        git(self.root, 'add', '.')
        git(self.root, '-c', 'user.name=Weekly Tests', '-c', 'user.email=weekly@example.test', 'commit', '-qm', 'baseline')
        git(self.root, 'clone', '-q', '--local', '.', str(self.checkout))
        stack.enter_context(patch.object(weekly, 'ROOT', self.root))
        stack.enter_context(patch.object(weekly, 'TARGET', self.target))
        self.output = self.target / 'output'
        stack.enter_context(patch.dict(os.environ, {'GITHUB_OUTPUT': str(self.output), 'GITHUB_STEP_SUMMARY': ''}))

    def run_sources(self, fails_validation=False):
        # One source exits early with no report, another writes a success. --report is appended by the runner.
        succeed = ('import json,sys;from pathlib import Path;'
                   'Path(sys.argv[-1]).write_text(json.dumps({"sources":{"good":{"status":"changed","count":1}}}))')
        jobs = [('Source unavailable', [sys.executable, '-c', 'raise SystemExit(1)']),
                ('Validated source', [sys.executable, '-c', succeed])]
        with patch.object(weekly, 'steps', return_value=jobs), patch.object(weekly, 'validate') as validate, redirect_stdout(io.StringIO()):
            if fails_validation:
                validate.side_effect = ValueError('Broken snapshot')
            else:
                validate.return_value = {
                    'sources': 22, 'total': 300, 'taiwanese': 80, 'hakka': 60,
                    'local_evidence': {'exception': 1},
                    'changes': {'added': ['new-item'], 'changed': [], 'retained_after_withdrawal': []},
                }
            self.assertEqual(weekly.run(), 1)
        return json.loads((self.target / 'weekly-report.json').read_bytes())

    def test_partial_run_restores_exact_release_patch_in_new_checkout(self):
        report = self.run_sources()
        self.assertTrue(report['validated'])
        self.assertEqual(report['failed_steps'], ['Source unavailable'])
        self.assertEqual(report['sections']['Shared item catalog']['all municipalities']['added'], 1)
        self.assertEqual(report['sections']['Source unavailable']['importer']['status'], 'failed')
        self.assertEqual(report['sections']['Validated source']['good']['status'], 'changed')
        self.excluded.write_text('local-only edit\n')
        binary = self.root / 'data/search/cns-readings.bin'
        binary.write_bytes(b'\x00\xff\x01new CNS index\x00')
        new = self.root / 'data/service-updates/new.json'
        new.write_text('{"fresh":true}\n')
        removed = self.root / 'data/snapshots/.keep'
        removed.unlink()
        table = self.root / 'data/stop-windows/penghu-county/weekly.csv'
        table.write_text('stop,time\n1,15:00\n')
        weekly.proposal()
        artifact = self.target / 'weekly-changes.patch'
        self.assertIn('changed=true', self.output.read_text().splitlines())
        git(self.checkout, 'apply', '--index', '--binary', str(artifact))
        staged = git(self.checkout, 'diff', '--cached', '--name-only').decode().splitlines()
        self.assertEqual(sorted(staged), sorted(str(p.relative_to(self.root)) for p in [new, removed, binary, table]))
        for file in [new, table, binary]:
            self.assertEqual((self.checkout / file.relative_to(self.root)).read_bytes(), file.read_bytes())
        self.assertFalse((self.checkout / removed.relative_to(self.root)).exists())
        self.assertEqual((self.checkout / 'README.md').read_text(), 'unchanged\n')

    def test_failed_validation_withholds_proposal(self):
        report = self.run_sources(fails_validation=True)
        self.assertFalse(report['validated'])
        self.assertIn('Release validation', report['failed_steps'])
        (self.root / 'data/weekly/diff.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'validation failed'):
            weekly.proposal()
        self.assertFalse(self.output.exists())
        self.assertFalse((self.target / 'weekly-changes.patch').exists())

    def test_no_release_diff_suppresses_artifact_and_pr_jobs(self):
        self.run_sources()
        self.excluded.write_text('unrelated change\n')
        weekly.proposal()
        self.assertIn('changed=false', self.output.read_text().splitlines())
        self.assertEqual((self.target / 'weekly-changes.patch').read_bytes(), b'')


if __name__ == '__main__':
    unittest.main()
