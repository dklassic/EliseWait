"""Run every weekly importer, validate the release data and summarize independent results."""
import argparse
from collections import Counter
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from weekly_io import ROOT, json_bytes, stamp, write

TARGET = ROOT / "target"
CARGO = ["cargo", "run", "--quiet", "--locked", "-p", "trash-data", "--"]
# Only release data travels from the read-only refresh job into the PR job.
PROPOSAL = ["data/shared-item-identities.json", "data/municipal-items", "data/snapshots", "data/weekly", "data/service-updates", "data/stop-locations",
            "data/stop-windows/penghu-county", "data/reviewed-stops/kaohsiung.json",
            "data/search/cns-readings.bin",
            "data/search/regional-characters.tsv", "data/location/source.toml",
            "crates/trash-web/static/location-boundaries.json", "crates/trash-web/static/location-districts.js"]


def validate(refresh_identities=False):
    subprocess.run(CARGO + ["build-catalog"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(dir=TARGET) as directory:
        stage = Path(directory)
        shutil.copytree(ROOT / "crates/trash-web/static", stage, dirs_exist_ok=True)
        (stage / "data").mkdir(exist_ok=True)
        subprocess.run(CARGO + ["validate"], cwd=ROOT, check=True)
        audit_dir = stage / "audit"
        audit_dir.mkdir()
        subprocess.run([sys.executable, "scripts/bundle.py", stage, "--check-data",
                        "--shared-report-dir", audit_dir], cwd=ROOT, check=True)
        history_path = ROOT / "data/shared-item-identities.json"
        history = json.loads((audit_dir / "shared-identities.json").read_bytes())
        if refresh_identities:
            write(history_path, identity_bytes(history))
        elif json.loads(history_path.read_bytes()) != history:
            raise ValueError("Shared item history needs refreshing: python3 scripts/weekly_update.py shared-items")
        details = TARGET / "weekly-details"
        details.mkdir(exist_ok=True)
        for name in ("shared-items.json", "shared-rules.json"):
            write(details / name, (audit_dir / name).read_bytes())
        return json.loads((audit_dir / "shared-items.json").read_bytes())


def identity_bytes(history):
    # One row per item keeps even a large weekly proposal readable in review.
    rows = [json.dumps(key, ensure_ascii=False) + ":" + json.dumps(item, ensure_ascii=False,
            sort_keys=True, separators=(",", ":")) for key, item in sorted(history["items"].items())]
    redirects = json.dumps(history["redirects"], ensure_ascii=False, sort_keys=True, indent=2)
    return ('{\n"schema_version":1,\n"items":{\n' + ',\n'.join(rows)
            + '\n},\n"redirects":' + redirects + '\n}\n').encode()


def steps():
    def script(name, *extra):
        return [sys.executable, "scripts/" + name + ".py", *extra]
    return [
        ("Reference editions", script("weekly_reference", "--phase", "references")),
        ("Municipal snapshots and live feeds", [*CARGO, "refresh", "--weekly"]),
        ("Stop address registers", script("weekly_reference", "--phase", "addresses")),
        ("Municipal timetables", script("weekly_routes")),
        ("Clothing inventories", script("weekly_clothing")),
        ("Booking services and public notices", script("weekly_services")),
        ("New Taipei recycling items and photos", script("weekly_recycling")),
        ("New Taipei deployed photo cards", ["node", "scripts/weekly_recycling_browser.mjs"]),
        ("Municipal item directories, guide editions and original photos", script("weekly_municipal_items")),
        ("Municipal inline photo display", ["node", "scripts/weekly_municipal_photo_browser.mjs"]),
        ("Catalogues and review dates", script("weekly_catalog")),
    ]


def cell(value):
    # Upstream values may contain Markdown links and mention handles.
    return str(value).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace(
        "|", "&#124;").replace("[", "&#91;").replace("@", "&#64;").replace("\n", " ")[:400]


def summary(sections, problems):
    lines = ["## Weekly data update", ""]
    if problems:
        lines += ["Attention required for " + ", ".join(map(cell, problems)) + ".", ""]
    for title, sources in sections.items():
        counts = Counter(r["status"] for r in sources.values())
        lines += ["### " + title, "", ", ".join(f"{n} {cell(s)}" for s,n in sorted(counts.items())), ""]
        visible = [(k,r) for k,r in sorted(sources.items()) if r["status"] not in ("skipped","manual_review","unchanged")]
        if not visible:
            continue
        lines += ["| Source | Result | Details |", "|---|---|---|"]
        for key, result in visible:
            parts = [result.get("detail") or result.get("error") or result.get("action") or ""]
            for field in ("added", "changed", "removed", "count", "fresh", "newest_observation", "distinct_estimated_visits"):
                if result.get(field) is not None:
                    parts.append(f"{field} {result[field]}")
            lines.append("| " + " | ".join(map(cell, (key, result["status"], ", ".join(filter(None, parts))))) + " |")
        lines.append("")
    text = "\n".join(lines)
    if len(text.encode()) > 55000:
        text = text.encode()[:55000].decode(errors="ignore").rsplit("\n", 1)[0] + "\n…"
    artifact = "municipal-health artifact"
    if os.getenv("GITHUB_REPOSITORY") and os.getenv("GITHUB_RUN_ID"):
        run_url = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
        artifact = f"[municipal-health artifact]({run_url}#artifacts)"
    return f"{text}\n\nThe {artifact} contains every source result and field-level changes.\n"


def run():
    reports = TARGET / "weekly-details"
    reports.mkdir(exist_ok=True)
    sections = {}
    problems = []
    for i, (title, command) in enumerate(steps(), 1):
        path = reports / f"{i}.json"
        path.unlink(missing_ok=True)
        print(f"\n{title}", flush=True)
        code = subprocess.run([*command, "--report", path], cwd=ROOT).returncode
        try:
            results = json.loads(path.read_bytes())["sources"]
        except (OSError, KeyError, ValueError):
            results = {"importer": {"status":"failed", "detail":"Importer did not produce its report."}}
            code = 1
        sections[title] = results
        if code:
            problems.append(title)
    validated = False
    try:
        shared = validate(refresh_identities=True)
        changes = shared["changes"]
        sections["Shared item catalog"] = {"all municipalities": {
            "status": "validated", "count": shared["total"],
            "added": len(changes["added"]), "changed": len(changes["changed"]),
            "detail": f'{shared["sources"]} city and county directories; '
                      f'{len(changes["retained_after_withdrawal"])} retained identities; '
                      f'{shared["taiwanese"]} Taiwanese and {shared["hakka"]} Hakka items. '
                      f'{shared["local_evidence"]["exception"]} explicit exceptions. '
                      'See shared-items.json and shared-rules.json for identities and local exceptions.',
        }}
        validated = True
    except Exception as exc:
        problems.append("Release validation")
        sections["Release validation"] = {"bundle":{"status":"failed", "detail":str(exc)}}
    report = {"checked_at": stamp(), "validated": validated, "failed_steps": problems, "sections": sections}
    write(TARGET / "weekly-report.json", json_bytes(report))
    body = summary(sections, problems)
    write(TARGET / "weekly-summary.md", body.encode())
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(body)
    return int(bool(problems))


def proposal():
    report = json.loads((TARGET / "weekly-report.json").read_bytes())
    if not report["validated"]:
        raise ValueError("Release data validation failed")
    subprocess.run(["git", "add", "--", *PROPOSAL], cwd=ROOT, check=True)
    patch = subprocess.check_output(["git", "diff", "--cached", "--full-index", "--binary", "--", *PROPOSAL], cwd=ROOT)
    write(TARGET / "weekly-changes.patch", patch)
    if os.getenv("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            print("changed=" + ("true" if patch else "false"), file=f)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", nargs="?", choices=["run", "validate", "shared-items", "proposal"], default="run")
    args = parser.parse_args()
    TARGET.mkdir(exist_ok=True)
    if args.action == "validate":
        validate()
    elif args.action == "shared-items":
        validate(refresh_identities=True)
    elif args.action == "proposal":
        proposal()
    else:
        with (TARGET / "weekly-update.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return run()


if __name__ == "__main__":
    raise SystemExit(main())
