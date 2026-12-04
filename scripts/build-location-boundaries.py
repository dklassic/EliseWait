# /// script
# requires-python = ">=3.11"
# dependencies = ["pyshp==2.3.1", "shapely==2.1.2"]
# ///
"""Build the browser lookup from an official township shapefile. Run with uv run."""
import argparse
from collections import defaultdict
import hashlib
import io
import json
from pathlib import Path
import tomllib
from urllib.request import urlopen
from zipfile import ZipFile

import shapefile
from shapely import union_all
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "crates/trash-web/static"
SCALE = 100_000
TOLERANCE_DEGREES = 0.0002


def encode_ring(ring):
    """Pack snapped coordinate deltas using signed, variable-length 5-bit groups."""
    encoded = []
    previous = (0, 0)
    # The decoder closes the ring from its last vertex back to the first.
    for lon, lat in list(ring.coords)[:-1]:
        point = (round(lon * SCALE), round(lat * SCALE))
        for value, last in zip(point, previous):
            delta = value - last
            unsigned = 2 * delta if delta >= 0 else -2 * delta - 1
            while unsigned >= 32:
                encoded.append(chr(63 + ((unsigned & 31) | 32)))
                unsigned >>= 5
            encoded.append(chr(63 + unsigned))
        previous = point
    return "".join(encoded)


def packed(geometry):
    simplified = geometry.simplify(TOLERANCE_DEGREES, preserve_topology=True)
    polygons = [simplified] if simplified.geom_type == "Polygon" else simplified.geoms
    return [
        [*[round(c * SCALE) for c in polygon.bounds],
         encode_ring(polygon.exterior), *(encode_ring(hole) for hole in polygon.interiors)]
        for polygon in polygons
    ]


def read_layer(archive, layer):
    with shapefile.Reader(**{
        suffix: io.BytesIO(archive.read(f"{layer}.{suffix}"))
        for suffix in ("shp", "shx", "dbf")
    }) as reader:
        for row in reader.iterShapeRecords():
            yield row.record, shape(row.shape.__geo_interface__)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", nargs="?", type=Path, help="already-downloaded NLSC source ZIP")
    parser.add_argument("--source", type=Path, default=ROOT / "data/location/source.toml")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    source = tomllib.loads(args.source.read_text())
    if args.archive:
        content = args.archive.read_bytes()
    else:
        with urlopen(source["resource"], timeout=60) as response:
            content = response.read()
    if hashlib.sha256(content).hexdigest() != source["sha256"]:
        raise ValueError("Check the new NLSC release against the recorded source digest")

    areas = {a["name_zh"]: a["id"] for a in tomllib.loads((ROOT / "data/areas.toml").read_text())["area"]}
    geometry = defaultdict(dict)
    names = defaultdict(dict)
    with ZipFile(io.BytesIO(content)) as archive:
        for row, geom in read_layer(archive, source["layer"]):
            area, name = areas[row.COUNTYNAME], row.TOWNNAME
            if name in geometry[area] or not row.TOWNENG.strip() or not geom.is_valid:
                raise ValueError(f"Invalid township entry for {row.COUNTYNAME}{name}")
            names[area][name] = row.TOWNENG.strip()
            geometry[area][name] = geom

        # The archive also supplies a Majia layer extending into other township
        # polygons. Preserve both claims so these locations resolve only to Pingtung.
        for row, geom in read_layer(archive, source["supplementary_layer"]):
            towns = geometry[areas[row.COUNTYNAME]]
            towns[row.TOWNNAME] = towns[row.TOWNNAME].union(geom)

    if set(geometry) != set(areas.values()) or sum(map(len, geometry.values())) != 368:
        raise ValueError("Review the changed municipality or township coverage")

    counties = {}
    towns = {}
    for area, districts in sorted(geometry.items()):
        # Dissolve the full geometry first so a township border cannot introduce
        # a false county border when a resident's accuracy radius straddles it.
        counties[area] = packed(union_all(list(districts.values()), grid_size=0.0000001))
        towns[area] = {name: packed(geom) for name, geom in sorted(districts.items())}
    payload = {"scale": SCALE, "margin_m": 30, "counties": counties, "districts": towns}
    (args.output / "location-boundaries.json").write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    (args.output / "location-districts.js").write_text(
        "// Generated from NLSC township names by scripts/build-location-boundaries.py.\n"
        + "export const districtNames = " + json.dumps(names, ensure_ascii=False, sort_keys=True, indent=2) + ";\n"
    )


if __name__ == "__main__":
    main()
