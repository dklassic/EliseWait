"""Check the original photo bytes and deployed thumbnails without retaining image files."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import IncompleteRead
from io import BytesIO
import re
from threading import Event
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import warnings

from weekly_io import checked_url, retry_delay

CITY = "https://recycle.ntpc.gov.tw"
DEPLOYMENT = "https://elise-wait.chosenconcept.workers.dev"
LIMIT = 24 << 20
MAX_PIXELS = 40_000_000
PHOTO_PATH = re.compile(r"/Upload/[a-zA-Z0-9_.-]+")
THUMB_PATH = re.compile(r"/media/new-taipei/[a-zA-Z0-9_.-]+")


def approve(url, origin, pattern):
    parsed = urlsplit(url)
    checked_url(url, {urlsplit(origin).hostname})
    if parsed.query or not pattern.fullmatch(parsed.path) or parsed.path.endswith(("/.", "/..")):
        raise ValueError("Unexpected image URL: " + url)
    return url


def request(url, origin, pattern, *, data=None, limit=LIMIT):
    class Redirects(HTTPRedirectHandler):
        def redirect_request(self, request, fp, code, msg, headers, newurl):
            return super().redirect_request(request, fp, code, msg, headers, approve(newurl, origin, pattern))

    url = approve(url, origin, pattern)
    headers = {"User-Agent": "EliseWait-weekly-data/1.0"}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    req = Request(url, data=data, headers=headers)
    for attempt in range(2):
        try:
            with build_opener(Redirects()).open(req, timeout=20) as response:
                declared = response.headers.get("Content-Length")
                if declared and int(declared) > limit:
                    raise ValueError("Response exceeds byte limit")
                payload = response.read(limit + 1)
                if declared and len(payload) != int(declared):
                    raise IncompleteRead(payload)
                if len(payload) > limit:
                    raise ValueError("Response exceeds byte limit")
                return response.headers.get_content_type(), payload
        except (OSError, IncompleteRead) as exc:
            delay = retry_delay(exc)
            if attempt or delay is None:
                raise
            if isinstance(exc, HTTPError):
                exc.close()
            time.sleep(delay)


def inspect_image(mime, payload, placeholder_hashes=()):
    from PIL import Image
    formats = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
    if not mime.startswith("image/"):
        raise ValueError("Non-image content type: " + mime)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(payload), formats=list(formats)) as img:
                w, h = img.size
                if w == 1 or h == 1:
                    raise ValueError("Placeholder-size image")
                if w * h > MAX_PIXELS:
                    raise ValueError("Image exceeds decoded pixel limit")
                img.load()
                body_type = formats[img.format]
    except (OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValueError("Unsupported or corrupt image body") from exc
    checksum = sha256(payload).hexdigest()
    if checksum in placeholder_hashes:
        raise ValueError("Known publisher placeholder image")
    return {"sha256": checksum, "width": w, "height": h, "bytes": len(payload),
            "content_type": body_type, "http_content_type": mime}


def examine(url, prior, now, fetch=request, *, thumbnail=False, placeholder_hashes=()):
    origin, path = (DEPLOYMENT, THUMB_PATH) if thumbnail else (CITY, PHOTO_PATH)
    entry = {**prior, "checked_at": now, "outcome": "attempted"}
    for key in ("deferred_at", "http_status"):
        entry.pop(key, None)
    try:
        mime, payload = fetch(url, origin, path)
        entry.update(inspect_image(mime, payload, placeholder_hashes))
    except HTTPError as exc:
        state = "missing" if exc.code in (404, 410) else "failed"
        detail = f"HTTP {exc.code}"
        entry["http_status"] = exc.code
        exc.close()
    except ValueError as exc:
        state, detail = "invalid", str(exc)
    except (OSError, IncompleteRead) as exc:
        state, detail = "failed", str(exc)
    else:
        state, detail = "ok", ""
        entry["last_ok"] = now
    entry.update(status=state)
    if state != "failed":
        entry["last_definitive_status"] = state
    if detail:
        entry["detail"] = detail[:250]
    else:
        entry.pop("detail", None)
    return entry


def sweep(urls, previous, now, fetch=request, *, time_budget=600, placeholder_hashes=()):
    # Finish unattempted URLs from a partial run first, even when the catalog order changes.
    urls = sorted(set(urls), key=lambda u: (previous.get(u, {}).get("outcome") != "deferred", u))
    cutoff = time.monotonic() + time_budget
    throttled = Event()

    def check(url):
        prior = previous.get(url, {})
        if throttled.is_set() or time.monotonic() >= cutoff:
            reason = "Publisher rate limit" if throttled.is_set() else "Weekly photo-check deadline"
            return url, {**prior, "status": prior.get("status", "failed"), "outcome": "deferred",
                         "deferred_at": now, "deferred_reason": reason}
        entry = examine(url, prior, now, fetch, placeholder_hashes=placeholder_hashes)
        entry.pop("deferred_reason", None)
        if entry.get("http_status") == 429:
            throttled.set()
        return url, entry

    with ThreadPoolExecutor(max_workers=2) as pool:
        return dict(pool.map(check, urls))
