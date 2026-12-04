"""Read publisher downloads and stage reproducible weekly data proposals."""
from contextlib import contextmanager
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import tempfile
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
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


def download(url, hosts, limit=32 << 20):
    class PublisherRedirect(HTTPRedirectHandler):
        def redirect_request(self, request, fp, code, msg, headers, newurl):
            return super().redirect_request(request, fp, code, msg, headers, checked_url(newurl, hosts))

    opener = build_opener(PublisherRedirect())
    request = Request(checked_url(url, hosts), headers={"User-Agent": "EliseWait-weekly-data/1.0",
                                                        "Accept": "*/*"})
    with opener.open(request, timeout=60) as response:
        if int(response.headers.get("Content-Length", "0")) > limit:
            raise ValueError(f"Publisher download exceeds {limit} bytes")
        data = response.read(limit + 1)
        if not data or len(data) > limit:
            raise ValueError("Empty or oversized publisher download")
        return data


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
