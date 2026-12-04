"""Read an official CSV directly or from the national catalogue's quality-checked copy."""
import csv
from datetime import datetime, timedelta
from hashlib import md5
from http.client import IncompleteRead
import io
import re

from weekly_io import TAIWAN, checked_url, digest, download


def csv_digest(raw):
    # Hash cells with deterministic escaping, independent of the publisher's CSV serialization.
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerows(csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True))
    return digest(output.getvalue().encode())


def fetch_csv(meta, distribution, hosts, limit, fetch=download, *, prefer_mirror=False):
    original = distribution["resourceDownloadUrl"]
    url = checked_url(original, hosts)
    if prefer_mirror:
        try:
            return mirror_csv(meta, distribution, limit, fetch)
        except (OSError, IncompleteRead, KeyError, TypeError, ValueError):
            body = fetch(url, hosts, limit)
            return body, {"url": url, "sha256": digest(body)}
    try:
        body = fetch(url, hosts, limit)
    except (OSError, IncompleteRead):
        return mirror_csv(meta, distribution, limit, fetch)
    return body, {"url": url, "sha256": digest(body)}


def mirror_csv(meta, distribution, limit, fetch=download):
    return quality_copy(meta, distribution, "CSV", limit, fetch)


def quality_copy(meta, distribution, fmt, limit, fetch=download):
    original = distribution["resourceDownloadUrl"]
    if (fmt not in {"CSV", "JSON"} or meta.get("license") != "1" or not re.fullmatch(r"[0-9]+", str(meta.get("datasetId")))
            or distribution not in meta["distribution"] or distribution.get("resourceFormat", "").upper() != fmt):
        raise ValueError(f"Cannot identify a licensed national catalogue {fmt} distribution")
    # The catalogue publishes these per-resource links under quality_download.csv.
    # md5_url is the portal's lookup key for the original URL, not a content checksum.
    try:
        checked = datetime.fromisoformat(distribution["resourceQualityCheckTime"])
        revised = datetime.fromisoformat(meta["modifiedDate"])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(f"National {fmt} has no usable quality-check or catalogue revision time") from exc
    now = datetime.now(TAIWAN).replace(tzinfo=None)
    if checked < revised or checked > now or now - checked > timedelta(days=7):
        raise ValueError(f"National {fmt} check {checked} is stale or future for revision {revised}")
    key = md5(original.encode(), usedforsecurity=False).hexdigest()
    mirror = f"https://quality.data.gov.tw/dq_download_{fmt.lower()}.php?nid={meta['datasetId']}&md5_url={key}"
    body = fetch(mirror, {"quality.data.gov.tw"}, limit)
    return body, {"url": mirror, "sha256": digest(body), "quality_checked": checked.isoformat(timespec="seconds")}


def observed_at(transport):
    return transport.get("quality_checked") or datetime.now(TAIWAN).replace(tzinfo=None).isoformat(timespec="seconds")


def check_replacement(transport, last_observed):
    if "quality_checked" in transport and last_observed:
        if datetime.fromisoformat(transport["quality_checked"]) < datetime.fromisoformat(last_observed):
            raise ValueError("National CSV predates the last accepted source content")


def csv_evidence(original, content, transport, prior):
    """Keep the adoption's byte hash/transport when both serializations contain the same rows."""
    checksum = digest(content)
    if transport is None:
        transport = {"url": original, "sha256": checksum}
    if checksum != transport["sha256"]:
        raise ValueError("CSV transfer checksum mismatch")
    canonical = csv_digest(content)
    if prior.get("url") == original and (prior.get("csv_sha256") == canonical or prior.get("sha256") == checksum):
        return {**prior, "csv_sha256": canonical}
    check_replacement(transport, prior.get("observed_at"))
    result = {"url": original, "sha256": checksum, "csv_sha256": canonical, "observed_at": observed_at(transport)}
    if "quality_checked" in transport:
        result["retrieved_from"] = transport["url"]
    return result
