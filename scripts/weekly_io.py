"""Read publisher downloads and stage reproducible weekly data proposals."""
from contextlib import contextmanager
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.client import IncompleteRead
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import socket
import time
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
TAIWAN = ZoneInfo("Asia/Taipei")


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def digest(data):
    return sha256(data).hexdigest()


def read_json(path, default=None):
    return json.loads(path.read_bytes()) if path.exists() else default


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode()


def snapshot_bytes(snapshot):
    meta = {k: v for k, v in snapshot.items() if k != 'records'}
    header = json.dumps(meta, ensure_ascii=False, indent=2, sort_keys=True)[:-2]
    rows = [json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(',', ':')) for r in snapshot['records']]
    return (header + ',\n  "records": [\n    ' + ',\n    '.join(rows) + '\n  ]\n}\n').encode()


def write(path, data):
    if path.exists() and path.read_bytes() == data:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fchmod(f.fileno(), 0o644)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


@contextmanager
def preserve_on_error(paths):
    """Revert this source's files together if generating or validating its release fails."""
    with tempfile.TemporaryDirectory() as backup:
        files = {}
        for i, path in enumerate(paths):
            files[path] = None
            if path.exists():
                copy = Path(backup) / str(i)
                shutil.copy2(path, copy)
                files[path] = copy
        try:
            yield
        except BaseException:
            for path, copy in files.items():
                if copy is None:
                    path.unlink(missing_ok=True)
                else:
                    shutil.copy2(copy, path)
            raise


def checked_url(url, hosts):
    endpoint = urlsplit(url)
    if (endpoint.scheme != "https" or endpoint.username or endpoint.password or endpoint.port
            or endpoint.fragment or endpoint.hostname not in hosts):
        raise ValueError(f"Unapproved publisher endpoint {url}")
    return quote(url, safe=":/?%&=+,;()@!$'[]~*-._")


def retry_delay(error):
    if isinstance(error, HTTPError):
        if error.code not in {408, 429, 500, 502, 503, 504}:
            return None
        after = error.headers.get("Retry-After") if error.headers is not None else None
        if after:
            after = after.strip()
            if after.isascii() and after.isdigit():
                seconds = int(after)
            else:
                try:
                    until = parsedate_to_datetime(after)
                    seconds = max(0, (until - datetime.now(timezone.utc)).total_seconds())
                except (TypeError, ValueError, OverflowError):
                    return None
            # Respect a longer cooldown by leaving it for a subsequent run.
            return seconds if seconds <= 5 else None
        return 1
    cause = error.reason if isinstance(error, URLError) else error
    if isinstance(cause, socket.gaierror):
        return 1 if cause.errno == socket.EAI_AGAIN else None
    return 1 if isinstance(cause, (TimeoutError, ConnectionError, IncompleteRead)) else None


def download(url, hosts, limit=32 << 20, *, ssl_context=None):
    class PublisherRedirect(HTTPRedirectHandler):
        def redirect_request(self, request, fp, code, msg, headers, newurl):
            return super().redirect_request(request, fp, code, msg, headers, checked_url(newurl, hosts))

    opener = build_opener(PublisherRedirect(), HTTPSHandler(context=ssl_context))
    request = Request(checked_url(url, hosts), headers={"User-Agent": "EliseWait-weekly-data/1.0",
                                                        "Accept": "*/*"})
    for attempt in range(2):
        try:
            with opener.open(request, timeout=60) as response:
                header = response.headers.get("Content-Length")
                length = int(header) if header is not None else None
                if length is not None and length > limit:
                    raise ValueError(f"Publisher download exceeds {limit} bytes")
                data = response.read(limit + 1)
                if length is not None and len(data) < length:
                    raise IncompleteRead(data, length - len(data))
                if not data or len(data) > limit:
                    raise ValueError("Empty or oversized publisher download")
                return data
        except (OSError, IncompleteRead) as exc:
            delay = retry_delay(exc)
            if attempt or delay is None:
                raise
            if isinstance(exc, HTTPError):
                exc.close()
            time.sleep(delay)


def catalogue(dataset_id):
    data = json.loads(download(f"https://data.gov.tw/api/v2/rest/dataset/{dataset_id}", {"data.gov.tw"}, 3 << 20))
    result = data.get("result")
    if not data.get("success") or not isinstance(result, dict) or str(result.get("datasetId")) != str(dataset_id):
        raise ValueError(f"No current government catalogue metadata for {dataset_id}")
    return result


def distributions(meta, fmt):
    if meta.get("license") != "1":
        raise ValueError(f"Review the licence of dataset {meta.get('datasetId')}")
    return [d for d in meta["distribution"] if d["resourceFormat"].upper() == fmt]
