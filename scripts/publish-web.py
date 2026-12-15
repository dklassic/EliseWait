"""Finalize the web service worker and switch to the completed local release."""
import fcntl
import hashlib
import json
from pathlib import Path
import sys

stage = Path(sys.argv[1])

# Cache the dictionary and shell together. Geographic snapshots are cached on first use.
files = [p for p in sorted(stage.rglob("*")) if p.is_file() and
         "snapshots" not in p.relative_to(stage).parts and "media" not in p.relative_to(stage).parts and
         p.relative_to(stage).parts[0] not in ("editions", "reminder-data") and
         p.name not in ("sw.js", "location-boundaries.json")]
digest = hashlib.sha256()
for path in files + sorted((stage / "data/snapshots").glob("*.json")) + [stage / "location-boundaries.json", stage / "sw.js"]:
    digest.update(path.relative_to(stage).as_posix().encode())
    digest.update(path.read_bytes())
worker = stage / "sw.js"
worker.write_text(worker.read_text().replace('"BUILD_VERSION"', json.dumps(digest.hexdigest()[:16]))
                  .replace('["BUILD_FILES"]', json.dumps([p.relative_to(stage).as_posix() for p in files])))


# Replace the generated output only after all assets and the worker are complete.
# Concurrent local builds may compile in parallel and serialize this final rename.
with Path("target/guide-publish.lock").open("w") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    destination = Path("dist")
    previous = stage.parent / "previous"
    if destination.exists():
        destination.rename(previous)
    try:
        stage.rename(destination)
    except OSError:
        if previous.exists():
            previous.rename(destination)
        raise
