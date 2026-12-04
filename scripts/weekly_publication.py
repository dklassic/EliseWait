"""Validate an existing weekly proposal against a newer default-branch checkout."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys


def unrelated(path):
    return (
        path in {
            "README.md", "README-full.md", "CONTRIBUTING.md",
            "data/stop-estimate-reviews/kaohsiung.json", "data/truck-coverage-evidence.json",
            "scripts/review-kaohsiung-city-estimates.mjs", "scripts/review-kaohsiung-service.mjs",
            "scripts/review-kaohsiung-weekdays.py",
        }
        or (path.startswith("docs/") and path.endswith(".md"))
        or (path.startswith("tests/") and (
            path.endswith(".test.mjs") or (Path(path).name.startswith("test_") and path.endswith(".py"))
        ))
    )


def validate_base(checkout, original, head, patch):
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=checkout)

    def names(*args):
        return {os.fsdecode(item) for item in git("diff", "--no-renames", "--name-only", "-z", *args).split(b"\0") if item}

    if git("rev-parse", "HEAD").decode().strip() != head:
        raise ValueError("The validation checkout must match the current default-branch revision.")
    git("merge-base", "--is-ancestor", original, head)
    changed = names(original, head, "--")
    protected = sorted(path for path in changed if not unrelated(path))
    if protected:
        raise ValueError("Default branch changed weekly inputs or other protected paths: " + ", ".join(protected))
    if git("status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("The publication check needs a clean, separate checkout.")
    git("apply", "--index", "--binary", str(patch.resolve()))
    overlap = changed & names("--cached", "--")
    if overlap:
        raise ValueError("Default branch also changed proposed data: " + ", ".join(sorted(overlap)))
    subprocess.run([sys.executable, "scripts/weekly_update.py", "validate"], cwd=checkout, check=True)
    # A rebuild that changes tracked files would produce a different proposal.
    git("diff", "--quiet", "--exit-code")


def publication_plan(report, patch, original, examined, certified, current, run_id, attempt):
    if report.get("validated") is not True or not isinstance(report.get("failed_steps"), list):
        raise ValueError("The original weekly report did not confirm bundle validation.")
    if not patch.is_file() or not patch.stat().st_size:
        raise ValueError("The validated proposal patch is missing or empty.")
    if not all(re.fullmatch(r"[0-9a-f]{40}", revision) for revision in (original, examined, current)):
        raise ValueError("Missing or invalid source or default-branch revision.")
    if certified and certified != examined:
        raise ValueError("The certified revision differs from the examined base.")
    if not all(re.fullmatch(r"[1-9][0-9]*", value) for value in (run_id, attempt)):
        raise ValueError("Invalid workflow run or attempt number.")
    if current == certified:
        branch = f"codex/weekly-partial-{run_id}" if report["failed_steps"] else "codex/weekly-data-refresh"
        return branch, ""
    note = (
        "## Draft requires reconciliation\n\n"
        f"The weekly job fetched its sources and validated this patch at `{original}`. "
        f"The default branch was at `{current}` when publication was prepared. "
        + (f"The read-only job certified `{certified}` before the branch advanced again."
           if certified else f"The read-only job could not certify the patch against `{examined}`.")
        + "\n\nBefore marking this draft ready, reconcile the patch with the latest default branch, "
          "rerun the affected publisher checks, and validate the combined resident-facing bundle. "
          "The CI run on this draft tests the patch on its original source revision.\n\n"
    )
    return f"codex/weekly-reconcile-{run_id}-{attempt}", note


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    check = actions.add_parser("check")
    check.add_argument("checkout", type=Path)
    check.add_argument("original")
    check.add_argument("head")
    check.add_argument("patch", type=Path)
    actions.add_parser("plan").add_argument("current")
    args = parser.parse_args()
    if args.action == "check":
        return validate_base(args.checkout, args.original, args.head, args.patch)
    target = Path("target")
    branch, note = publication_plan(
        json.loads((target / "weekly-report.json").read_bytes()), target / "weekly-changes.patch",
        os.environ["GITHUB_SHA"], os.environ["EXAMINED_BASE"], os.environ.get("COMPATIBLE_BASE", ""),
        args.current, os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_RUN_ATTEMPT"])
    summary = target / "weekly-summary.md"
    body = summary.read_text()
    if not body.strip():
        raise ValueError("Missing the original weekly summary.")
    if note:
        summary.write_text(note + body)
    print(branch, "draft" if note else "ready")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
