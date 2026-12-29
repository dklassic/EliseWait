"""Validate municipal image bodies before making a photo available on an item card."""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
from threading import Event
import time
from urllib.error import HTTPError

from weekly_io import download
from weekly_recycling_photos import LIMIT, MAX_PIXELS, inspect_image

HOSTS = {"taipei": "dep-recycle.gov.taipei", "taoyuan": "recycle.tyoem.gov.tw",
         "taichung": "recycle.epb.taichung.gov.tw", "changhua": "www.chepb.gov.tw"}
INLINE = {"taoyuan", "taichung"}


def image_state(area, url, previous, fetch=download):
    from PIL import Image
    try:
        payload = fetch(url, {HOSTS[area]}, limit=LIMIT)
        with Image.open(BytesIO(payload)) as image:
            mime = Image.MIME.get(image.format, "")
            w, h = image.size
            if w * h > MAX_PIXELS and image.format == "JPEG":
                # Large originals still serve as references. Decode the JPEG stream at
                # reduced resolution without allocating its full-size pixel buffer.
                image.draft("RGB", (1200, 1200))
                if image.width * image.height > MAX_PIXELS:
                    raise ValueError("Image exceeds decoded pixel limit")
                image.load()
                return {"sha256": sha256(payload).hexdigest(), "width": w, "height": h, "status": "ok"}
        checked = inspect_image(mime, payload)
        return {k: checked[k] for k in ("sha256", "width", "height")} | {"status": "ok"}
    except HTTPError as exc:
        status = exc.code
        exc.close()
        if status in (404, 410):
            return {"status": "missing", "detail": f"HTTP {status}"}
        return {**previous, "status": "unavailable", "detail": f"HTTP {status}"}
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        return {**previous, "status": "unavailable", "detail": str(exc)[:200]}


def check_area(area, rows, previous, *, time_budget=420):
    urls = sorted({url for row in rows for url in row.get("photos", [])},
                  key=lambda u: (not previous.get(u, {}).get("deferred"), u))
    deadline = time.monotonic() + time_budget
    throttled = Event()

    def check(url):
        old = previous.get(url, {})
        if throttled.is_set() or time.monotonic() >= deadline:
            return url, {**old, "status": old.get("status", "unverified"), "deferred": True}
        entry = image_state(area, url, old)
        entry.pop("deferred", None)
        if entry.get("detail") in ("HTTP 403", "HTTP 429"):
            throttled.set()
        return url, entry
    with ThreadPoolExecutor(max_workers=2) as pool:
        health = dict(pool.map(check, urls))
    # Several formerly different images turning into identical bytes can mean the
    # publisher returned its "unavailable" picture with a successful HTTP status.
    replacements = defaultdict(set)
    for url, entry in health.items():
        old = previous.get(url, {})
        if entry["status"] == "ok" and not entry.get("deferred") and old.get("sha256") and old["sha256"] != entry["sha256"]:
            replacements[entry["sha256"]].add(old["sha256"])
    for url, entry in health.items():
        old = previous.get(url, {})
        if entry["status"] == "ok" and not entry.get("deferred") and (len(replacements[entry["sha256"]]) >= 3
                or old.get("status") == "review_image" and old.get("sha256") == entry["sha256"]):
            entry.update(status="review_image", detail="Several different originals changed to this image.")
    # Deferred rows retain their last known status, not a result from this pass.
    counts = Counter(entry["status"] for entry in health.values() if not entry.get("deferred"))
    deferred = len(health) - sum(counts.values())
    parts = [f"{n} {s}" for s, n in sorted(counts.items())]
    if deferred:
        parts.append(f"{deferred} deferred until the next pass")
    detail = ", ".join(parts)
    return health, {"status": "checked" if not deferred and counts["ok"] == len(urls) else "failed",
                    "count": len(urls), "detail": detail}
