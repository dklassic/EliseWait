"""Validate an existing weekly proposal against a newer default-branch checkout."""
import argparse
import os
from pathlib import Path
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("original")
    parser.add_argument("head")
    parser.add_argument("patch", type=Path)
    args = parser.parse_args()
    try:
        validate_base(args.checkout, args.original, args.head, args.patch)
    except (ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
