"""Refresh official address registers, boundary polygons and offline language tables."""
import argparse
import csv
from datetime import date, datetime
from http.client import IncompleteRead
import io
import json
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import tomllib
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

from weekly_kinmen import refresh as kinmen_addresses
from western_house_numbers import COUNTIES
from weekly_csv import fetch_csv
from weekly_io import (ROOT, TAIWAN, catalogue, checked_url, digest, distributions, download, json_bytes,
                       preserve_on_error, read_json, stamp, write)

DATA = ROOT / "data"
STATIC = ROOT / "crates/trash-web/static"


def run(*args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def single(items, label):
    if len(items) != 1:
        raise ValueError(f"Expected one {label}, found {len(items)}")
    return items[0]


def keep_coverage(old_count, new_count, label):
    if not new_count or new_count * 5 < old_count * 4:
        raise ValueError(f"Review {label} coverage: {old_count} to {new_count}")


def language_tables(tmp, key, releases, output, build):
    files = {}
    for label, (url, hosts) in releases.items():
        body = download(url, hosts, limit=48 << 20)
        path = tmp / label
        path.write_bytes(body)
        files[label] = {"url": url, "sha256": digest(body)}
    provenance = DATA / "weekly" / (key + ".json")
    last = read_json(provenance, {})
    result, count, old_count = build(tmp, output)
    keep_coverage(old_count, count, key)
    changed = output.read_bytes() != result
    with preserve_on_error([output, provenance]):
        write(output, result)
        write(provenance, json_bytes({"resources": files, "sha256": digest(result), "rows": count}))
    return {"status": "changed" if changed or files != last.get("resources") else "unchanged",
            "count": count, "detail": "Verified source digests and regenerated the offline table."}


def bounded_member(archive, name, limit=48 << 20):
    if archive.getinfo(name).file_size > limit:
        raise ValueError("Oversized archive member")
    return archive.read(name)


def cns(tmp):
    registry = tomllib.loads((DATA / "sources.toml").read_text())
    source = next(s for s in registry["source"] if s["id"] == "cns-character-readings")
    access = registry["access"][source["access"]]
    if access["automated"] != "permitted" or source["weekly"] != "reference":
        return {"status": "skipped", "detail": "CNS automatic retrieval is disabled."}
    urls = {r["resourceDownloadUrl"] for r in distributions(catalogue(5961), "ZIP")}
    if not set(source["resources"].values()) <= urls:
        raise ValueError("CNS catalogue moved a registered archive; review its identity")
    releases = {name: (url, set(access["hosts"])) for name, url in source["resources"].items()}

    def build(tmp, output):
        mapping = tmp / "mapping"
        mapping.mkdir()
        with ZipFile(tmp / "unicode") as archive:
            names = [name for name in archive.namelist() if re.fullmatch(r"Unicode/CNS2UNICODE_[^/]+\.txt", name)]
            if not names or len(names) != len(set(names)):
                raise ValueError("Missing or duplicate CNS mapping files")
            for name in names:
                (mapping / Path(name).name).write_bytes(bounded_member(archive, name))
        sounds = tmp / "CNS_phonetic.txt"
        with ZipFile(tmp / "zhuyin") as archive:
            sounds.write_bytes(bounded_member(archive, "CNS_phonetic.txt"))
        body = run("cargo", "run", "--quiet", "--locked", "-p", "trash-core", "--example", "import_cns",
                   "--", mapping, sounds, stdout=subprocess.PIPE).stdout
        if len(body) % 8:
            raise ValueError("Incomplete CNS reading")
        return body, len(body) // 8, output.stat().st_size // 8

    return language_tables(tmp, source["id"], releases, DATA / "search/cns-readings.bin", build)


def regional(tmp):
    releases = {
        "Taiwanese.ods": ("https://sutian.moe.edu.tw/media/senn/ods/kautian.ods", {"sutian.moe.edu.tw"}),
        "Sixian.ods": ("https://hakkadict.moe.edu.tw/static/resource/客語資源下載/本辭典的文字/四縣腔詞條詞目文字.ods",
                       {"hakkadict.moe.edu.tw"})}

    def build(tmp, output):
        for name in releases:
            with ZipFile(tmp / name) as archive:
                if archive.getinfo("content.xml").file_size > 350 << 20:
                    raise ValueError("Unusually large dictionary document")
        result = run(sys.executable, ROOT / "scripts/import-regional-readings.py", *[tmp / name for name in releases],
                     stdout=subprocess.PIPE).stdout
        rows = result.decode().splitlines()
        if any(len(row.split("\t")) != 3 for row in rows):
            raise ValueError("Unexpected regional reading format")
        return result, len(rows), len(output.read_bytes().splitlines())

    return language_tables(tmp, "regional-readings", releases, DATA / "search/regional-characters.tsv", build)


BOUNDARY_ASSETS = ("location-boundaries.json", "location-districts.js")
NLSC_OID = "2.16.886.101.20003.20001.20053"


def boundary_proof(meta, source, folder):
    areas = tomllib.loads((DATA / "areas.toml").read_text())["area"]
    names = {area["name_zh"]: area["id"] for area in areas}
    requirements = (ROOT / "scripts/weekly-requirements.txt").read_text().splitlines()
    return {
        "catalogue": {"id": int(meta["datasetId"]), "publisher_oid": meta["publisherOID"], "licence": meta["license"],
                      "modified": meta["modifiedDate"], "shp": source["resource"]},
        "archive_sha256": source["sha256"], "layer": source["layer"], "supplementary_layer": source["supplementary_layer"],
        "source_catalogue": source["catalog"], "source_licence": source["license_url"],
        "generator_sha256": digest((ROOT / "scripts/build-location-boundaries.py").read_bytes()),
        "geometry_requirements": sorted(line for line in requirements if line.startswith(("pyshp==", "shapely=="))),
        "municipality_names_sha256": digest(json_bytes(names)),
        "assets": {name: digest((folder / name).read_bytes()) for name in BOUNDARY_ASSETS},
    }


def boundary_origin_unavailable(error):
    if isinstance(error, HTTPError):
        return error.code in {403, 408, 429, 500, 502, 503, 504}
    cause = error.reason if isinstance(error, URLError) else error
    return isinstance(cause, (TimeoutError, ConnectionError, socket.gaierror))


def retained_boundaries(meta, source, url, proof, errors):
    # A missing release, a bad download and an unavailable host have different meanings.
    for _, error in errors:
        if not boundary_origin_unavailable(error):
            raise error
    if (not proof or url != source["resource"] or meta["modifiedDate"][:10] != str(source["publisher_updated"])
            or proof != boundary_proof(meta, source, STATIC)):
        raise ValueError("Archive unavailable; catalogue release, generator inputs or local outputs lack a matching verified edition")
    last = read_json(DATA / "weekly/reference-checks.json", {}).get("township-geometry", {}).get("checked")
    if not last:
        raise ValueError("Missing last full boundary archive verification date")
    return {"status": "retained_verified_edition", "resource": url, "archive_verified_on": last,
            "unavailable": {origin: str(error) for origin, error in errors},
            "detail": f"Catalogue revision and both local outputs match the verified edition. "
                      f"Archive downloads unavailable; last full archive verification {last}."}


def boundaries(tmp):
    path = DATA / "location/source.toml"
    source = tomllib.loads(path.read_text())
    meta = catalogue(7441)
    if str(meta.get("datasetId")) != "7441" or meta.get("publisherOID") != NLSC_OID:
        raise ValueError("Unexpected township catalogue dataset or publisher")
    if source["catalog"] != "https://data.gov.tw/dataset/7441" or source["license_url"] != "https://data.gov.tw/license":
        raise ValueError("Unexpected boundary catalogue or licence in the accepted source record")
    proof_path = DATA / "weekly/township-geometry.json"
    previous_proof = read_json(proof_path)
    resource = single(distributions(meta, "SHP"), "national township shapefile")["resourceDownloadUrl"]
    hosts = {"www.tgos.tw"}
    url = checked_url(resource, hosts)
    revised = date.fromisoformat(meta["modifiedDate"][:10])
    if revised > datetime.now(TAIWAN).date():
        raise ValueError("Future boundary catalogue revision")
    if revised < source["publisher_updated"]:
        raise ValueError("Boundary catalogue predates the checked-in release")
    transport = url
    try:
        archive = download(url, hosts, 96 << 20)
    except (OSError, IncompleteRead) as exc:
        # NLSC e-store > Open data > Physical files, title 鄉鎮市區界線(TWD97經緯度)1140318.
        # Its download identifier is tied to one release, independent of future TGOS editions.
        original = ("https://www.tgos.tw/tgos/VirtualDir/Product/"
                    "3fe61d4a-ca23-4f45-8aca-4a536f40f290/鄉(鎮、市、區)界線1140318.zip")
        if meta["modifiedDate"] != "2025-12-24 13:40:01" or unquote(url) != original:
            return retained_boundaries(meta, source, url, previous_proof, [(url, exc)])
        transport = ("https://whgis-nlsc.moi.gov.tw/DownlaodFiles.ashx?"
                     "DownloadGuid=4DEBBC76-1592-4F54-8148-6E62CA0220B5&DownloadType=OpendataFiles")
        try:
            archive = download(transport, {"whgis-nlsc.moi.gov.tw"}, 96 << 20)
        except (OSError, IncompleteRead) as mirror_error:
            return retained_boundaries(meta, source, url, previous_proof, [(url, exc), (transport, mirror_error)])
        if digest(archive) != "c5dc6c0f9a8cc1aad6758a0a6fb81b203718b37f42c5aa8e684262ca24a7d9dd":
            raise ValueError("NLSC e-store archive differs from the verified TGOS release")
    checksum = digest(archive)
    if (previous_proof and previous_proof["catalogue"]["modified"] == meta["modifiedDate"]
            and previous_proof["catalogue"]["shp"] == url and previous_proof["archive_sha256"] != checksum):
        raise ValueError("Township archive digest changed under the same catalogue edition")
    same_edition = (unquote(source["resource"]) == unquote(url) and source["sha256"] == checksum
                    and source["publisher_updated"] == revised)
    with ZipFile(io.BytesIO(archive)) as z:
        layer = single([n[:-4] for n in z.namelist() if re.fullmatch(r"TOWN_MOI_\d+\.shp", n, re.I)],
                       "main township layer")
        if sum(m.file_size for m in z.infolist()) > 512 << 20:
            raise ValueError("Oversized national boundary release")
    today = datetime.now(TAIWAN).date()
    changes = {"resource":json.dumps(url), "sha256":json.dumps(checksum), "layer":json.dumps(layer),
               "publisher_updated":str(revised), "app_updated":str(today), "app_checked":str(today)}
    spec = path.read_text()
    for key, value in changes.items():
        spec, count = re.subn(rf"^{key} = .*?$", lambda _: f"{key} = {value}", spec, flags=re.M)
        if count != 1:
            raise ValueError(f"Invalid boundary source field {key}")
    (tmp / "source.toml").write_text(spec)
    (tmp / "source.zip").write_bytes(archive)
    run(sys.executable, ROOT / "scripts/build-location-boundaries.py", tmp / "source.zip",
        "--source", tmp / "source.toml", "--output", tmp)
    proof = boundary_proof(meta, tomllib.loads(spec), tmp)
    if same_edition and all((STATIC / name).is_file() and (STATIC / name).read_bytes() == (tmp / name).read_bytes()
                            for name in BOUNDARY_ASSETS):
        write(proof_path, json_bytes(proof))
        return {"status": "unchanged", "resource": url, "retrieved_from": transport,
                "detail": "Verified the archive, licence and both generated boundary files."}
    with preserve_on_error([path, proof_path] + [STATIC / name for name in BOUNDARY_ASSETS]):
        for name in BOUNDARY_ASSETS:
            write(STATIC / name, (tmp / name).read_bytes())
        write(path, spec.encode())
        write(proof_path, json_bytes(proof))
        # A new geometry cannot invalidate the published district for an existing map pin.
        run("cargo", "run", "--quiet", "--locked", "-p", "trash-data", "--", "validate")
    return {"status":"changed", "resource": url, "retrieved_from": transport,
            "detail":f"Rebuilt 368 township boundaries from {layer}."}


MIAOLI_EDITION = re.compile(r"苗栗縣迄(\d{3})年(\d{1,2})月(\d{1,2})日門牌點位維護系統門牌座標資料")


def miaoli_edition(title):
    match = MIAOLI_EDITION.fullmatch(title)
    return date(int(match[1]) + 1911, int(match[2]), int(match[3])) if match else None


def latest_miaoli_dataset(index, today):
    # Each half-year is a separate dataset ID. Check the national directory when
    # a succeeding half-year has ended; within one edition use its small metadata API.
    current = date.fromisoformat(index["edition"])
    last_period = date(today.year, 6, 30) if today >= date(today.year, 6, 30) else date(today.year - 1, 12, 31)
    if today.month == 12 and today.day == 31:
        last_period = today
    current_id = int(index["catalog"].rsplit("/", 1)[1])
    if current >= last_period:
        return current_id
    content = download("https://data.gov.tw/datasets/export/csv", {"data.gov.tw"}, 128 << 20)
    editions = {}
    for row in csv.DictReader(io.StringIO(content.decode("utf-8-sig"))):
        when = miaoli_edition(row["資料集名稱"])
        if not when or when > today:
            continue
        if when in editions:
            raise ValueError("Duplicate Miaoli address-register edition")
        editions[when] = int(row["資料集識別碼"])
    if not editions or max(editions) < current or (current in editions and editions[current] != current_id):
        raise ValueError("Cannot reconcile the latest Miaoli edition with the published register")
    return editions[max(editions)]


def western_address_register(tmp, area):
    county = COUNTIES[area]
    index = DATA / f"stop-locations/{area}.json"
    old = read_json(index)
    today = datetime.now(TAIWAN).date()
    dataset = latest_miaoli_dataset(old, today) if area == "miaoli" else county["dataset"]
    meta = catalogue(dataset)
    edition = miaoli_edition(meta["title"]) if area == "miaoli" else date.fromisoformat(meta["modifiedDate"][:10])
    if (meta.get("publisherOID") != county["oid"] or not meta["title"].startswith(county["name"])
            or not edition or not date.fromisoformat(old["edition"]) <= edition <= today):
        raise ValueError("Unexpected publisher, title or edition in the western county address register")
    entry = single(distributions(meta, "CSV"), "county address CSV")
    url = entry["resourceDownloadUrl"]
    content = download(url, {county["host"]}, 48 << 20)
    info = {"resource": url, "sha256": digest(content), "dataset": dataset, "edition": str(edition),
            "title": meta["title"], "published": meta["publishedDate"][:10], "modified": meta["modifiedDate"][:10]}
    source = area + "-reviewed-stop-schedule"
    csv_path, release, staged = tmp / "register.csv", tmp / "release.json", tmp / "index.json"
    csv_path.write_bytes(content)
    release.write_bytes(json_bytes(info))
    run(sys.executable, ROOT / "scripts/western_house_numbers.py", area, csv_path, "--release", release, "--output", staged)
    return apply_address_index(area, source, index, staged)


def apply_address_index(area, source, index, staged, report=None):
    old, new = read_json(index), read_json(staged)
    keep_coverage(len(old["points"]), len(new["points"]), area)
    result = {"count": len(new["points"]), **(report or {})}
    if old == new:
        return {"status": "unchanged", **result}
    with preserve_on_error([index, DATA / f"snapshots/{source}.json"]):
        write(index, staged.read_bytes())
        run("cargo", "run", "--quiet", "--locked", "-p", "trash-data", "--", "apply-locations", source)
    return {"status": "changed", "detail": "Rebuilt exact municipal address matches.", **result}


def address_register(tmp, area):
    if area in COUNTIES:
        return western_address_register(tmp, area)
    ids = {"hsinchu-city":157547, "chiayi-city":179401, "taichung":177460}
    source = {"hsinchu-city":"hsinchu-city-stop-schedule", "chiayi-city":"chiayi-city-reviewed-stop-schedule",
              "taichung":"taichung-stop-schedule"}[area]
    meta = catalogue(ids[area])
    candidates = distributions(meta, "CSV")
    report = {}
    index = DATA / f"stop-locations/{area}.json"
    staged = tmp / "index.json"
    release = tmp / "release.json"
    if area == "hsinchu-city":
        if meta.get("publisherOID") != "2.16.886.101.90006.20002.20054":
            raise ValueError("Review the publisher of the Hsinchu City house-number register")
        resources = {}
        prefer_mirror = False
        for district in ("北區", "東區", "香山區"):
            entry = single([r for r in candidates if district in r["resourceDescription"]], district)
            body, transport = fetch_csv(meta, entry, {"odws.hccg.gov.tw"}, 32 << 20, download, prefer_mirror=prefer_mirror)
            prefer_mirror = "quality_checked" in transport
            (tmp / (district + ".csv")).write_bytes(body)
            resources[district] = {"url": entry["resourceDownloadUrl"], "transport": transport}
        release.write_bytes(json_bytes(resources))
        report["resources"] = resources
        run(sys.executable, ROOT / "scripts/build-hsinchu-stop-locations.py", "--directory", tmp,
            "--resources", release, "--output", staged)
    else:
        url = single(candidates, "municipal CSV")["resourceDownloadUrl"]
        if area == "chiayi-city":
            resource = url
            content = download(url, {"data.chiayi.gov.tw"}, 48 << 20)
            info = {"resource": resource, "sha256": digest(content)}
            script = "build-chiayi-stop-locations.py"
        else:
            listing = download(url, {"newdatacenter.taichung.gov.tw"}).decode("utf-8-sig").lstrip("\ufeff")
            editions = {}
            for row in csv.DictReader(io.StringIO(listing)):
                match = re.fullmatch(r"臺中市(\d{3})年(\d{1,2})月GIS門牌號碼", row["檔案名稱"])
                if row["縣市別代碼"] != "66000" or row["檔案格式"].lower() != "csv" or not match:
                    raise ValueError("Unexpected city address edition")
                month = date(int(match[1])+1911, int(match[2]), 1).isoformat()[:7]
                if month in editions:
                    raise ValueError("Duplicate Taichung address edition")
                editions[month] = row["地圖網址"]
            latest = max(editions)
            if latest > datetime.now(TAIWAN).date().isoformat()[:7]:
                raise ValueError("Future Taichung address edition")
            if latest < read_json(index)["edition"]:
                raise ValueError("Latest address edition predates bundled register")
            resource = checked_url(editions[latest], {"drive.google.com"})
            file_id = re.fullmatch(r"/file/d/([\w-]+)/view", urlsplit(resource).path)
            if not file_id:
                raise ValueError("Unrecognized municipal address download")
            content = download("https://drive.usercontent.google.com/download?id=" + file_id[1] +
                               "&export=download&confirm=t", {"drive.usercontent.google.com"}, 256 << 20)
            info = {"resource":resource, "edition":latest, "sha256": digest(content)}
            script = "build-taichung-stop-locations.py"
        csv_path = tmp / "register.csv"
        csv_path.write_bytes(content)
        del content
        release.write_bytes(json_bytes(info))
        run(sys.executable, ROOT / "scripts" / script, csv_path, "--release", release, "--output", staged)
    return apply_address_index(area, source, index, staged, report)


def main():
    import fcntl

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--phase", choices=["references", "addresses"], required=True)
    args = parser.parse_args()
    sources = {}
    jobs = ({"cns-character-readings":cns, "regional-readings":regional, "township-geometry":boundaries}
            if args.phase == "references" else
            {area+"-address-register":(lambda tmp, a=area: address_register(tmp, a))
             for area in ("hsinchu-city", "chiayi-city", "taichung", *COUNTIES)})
    if args.phase == "addresses":
        jobs["kinmen-address-register"] = kinmen_addresses
    successful = {}
    for source, task in jobs.items():
        try:
            if source == "regional-readings":
                editions_path = DATA / "weekly/regional-readings.json"
                old_resources = read_json(editions_path, {}).get("resources", {})
            with tempfile.TemporaryDirectory() as tmp:
                sources[source] = task(Path(tmp))
            status = sources[source]["status"]
            if status in {"changed", "unchanged"}:
                if source == "regional-readings":
                    for filename, edition in read_json(editions_path)["resources"].items():
                        successful[f"{source}/{filename}"] = status == "changed" and old_resources.get(filename) != edition
                else:
                    successful[source] = status == "changed"
        except Exception as exc:
            sources[source] = {"status":"failed", "detail":str(exc)}
        print(f"{source}: {sources[source]}", flush=True)
    if successful:
        # The two CLI phases share the register. Merge only this phase's successful reads.
        lock_path = DATA.parent / "target/reference-checks.lock"
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        with lock_path.open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            path = DATA / "weekly/reference-checks.json"
            checks = read_json(path, {})
            today = datetime.now(TAIWAN).date().isoformat()
            for key, adopted in successful.items():
                entry = checks.setdefault(key, {})
                entry["checked"] = max(today, entry.get("checked", today))
                if adopted:
                    entry["updated"] = max(today, entry.get("updated", today))
            write(path, json_bytes(checks))
    write(args.report, json_bytes({"sources": sources, "checked_at":stamp()}))
    return int(any(entry["status"] == "failed" for entry in sources.values()))


if __name__ == "__main__":
    raise SystemExit(main())
