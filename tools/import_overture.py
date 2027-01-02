#!/usr/bin/env python3
"""Builds the building files of public/data/ from Overture Maps, as compact boxes.

Source: the Overture Maps "buildings" theme, release RELEASE below (pinned: releases change every month, so a
newer one needs a deliberate edit here and a look at the result). It is OpenStreetMap footprints plus Microsoft
Global ML Building Footprints and Esri Community Maps, with heights taken from USGS 3DEP lidar where they exist.
Licences: ODbL (OpenStreetMap, Microsoft), CC BY 4.0 (Esri Community Maps). The JSON written here is a derived
database and is offered under ODbL, like the OpenStreetMap-derived files it replaces.

Needs DuckDB (pip install duckdb, in a virtual environment). It reads the Parquet files on S3 with a bounding-box
filter, so only the matching row groups are fetched: never download the whole set (about 280 GB). Each
region is fetched once and kept in .cache/ (delete a file there to fetch it again).

Each building becomes the smallest rectangle round its outline that lines up with one of its walls
(import_buildings_lib.box), trimmed back from rivers and lakes of public/data/water.json (clip_to_land), and is
written as [lat, lon, width m, depth m, angle of the width axis anticlockwise from east, height m]: the same six
fields as before, so nothing that reads them changes. Height: Overture `height`, else 3 m a floor plus one for
`num_floors`, else a default from the footprint area. Heights are capped at 90 m (the Atwood Building is 81 m).

Usage (from the repository root): import_overture.py [region ...]   (default: every region)
Prints the counts of each region. Add a region to REGIONS here and to src/terrain/regions.ts together.
"""
import json
import math
import re
import sys
from pathlib import Path

from import_buildings_lib import Water, box, clip_to_land

RELEASE = "2026-12-16.0"
SOURCE = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/*"
M_PER_DEG = 111320
MAX_HEIGHT = 90
MIN_AREA = 25  # Square metres of box below which a building is left out (the smallest sheds).
CACHE = Path(".cache")

# file -> (south, north, west, east). Boxes do not overlap: a building belongs to the box its middle is in.
REGIONS = {
    "buildings": (64.55, 64.95, -148.3, -146.9),  # Fairbanks, North Pole, Fort Wainwright, Eielson; loaded at start
    "buildings-anc": (61.05, 61.45, -150.10, -149.40),  # Anchorage to Eagle River
    "buildings-matsu": (61.45, 61.75, -149.75, -148.80),  # Wasilla, Palmer
    "buildings-nenana": (64.50, 64.60, -149.20, -149.00),
    "buildings-delta": (63.95, 64.10, -145.90, -145.55),  # Delta Junction
    "buildings-healy": (63.70, 64.00, -149.30, -148.70),  # Healy, Denali Park
    "buildings-talkeetna": (62.25, 62.40, -150.20, -149.95),
    "buildings-yukon": (66.50, 66.62, -145.40, -145.10),  # Fort Yukon
}


def fetch(name, south, north, west, east):
    """The region's buildings from Overture, kept as a Parquet file under .cache/ so it is fetched once."""
    path = CACHE / f"overture-{RELEASE}-{name}.parquet"
    if path.exists():
        return path
    import duckdb
    CACHE.mkdir(exist_ok=True)
    db = duckdb.connect()
    db.execute("install httpfs; load httpfs; install spatial; load spatial; set s3_region='us-west-2';")
    pad = 0.002  # Whole buildings that straddle the edge; the middle decides which file they go to.
    db.execute(f"""
        copy (select id, height, num_floors, class, is_underground, ST_AsText(geometry) as wkt
              from read_parquet('{SOURCE}', hive_partitioning=1)
              where bbox.xmax > {west - pad} and bbox.xmin < {east + pad}
                and bbox.ymax > {south - pad} and bbox.ymin < {north + pad})
        to '{path}.part' (format parquet)""")
    Path(f"{path}.part").rename(path)
    return path


def rings(wkt):
    """The outer ring of each polygon of a WKT POLYGON or MULTIPOLYGON, as lists of (lon, lat)."""
    out = []
    # Each polygon is "(ring, ring...)": its first ring is the outer one; the rest are courtyards.
    for poly in re.findall(r"\(\(([^()]*(?:\),\s*\([^()]*)*)\)\)", wkt):
        first = poly.split("),")[0].strip("() ")
        pts = [tuple(map(float, p.split())) for p in first.split(",")]
        if len(pts) >= 4:
            out.append(pts)
    return out


def default_height(area):
    # Stock values on purpose: buildings with no measured height (mostly Microsoft footprints) are recognised by them in the
    # browser, which replaces each with a varied height guessed from its footprint (`guessHeight` in src/terrain/buildings.ts).
    return 4 if area < 200 else 6 if area < 2000 else 9


def convert(path, region, water):
    import duckdb
    south, north, west, east = region
    rows = duckdb.connect().execute(
        f"select height, num_floors, is_underground, wkt from read_parquet('{path}')").fetchall()
    out, trimmed, dropped, measured = [], 0, 0, 0
    for height, floors, underground, wkt in rows:
        if underground:
            continue
        for pts in rings(wkt):
            lon0, lat0 = pts[0]
            k = M_PER_DEG * math.cos(math.radians(lat0))
            found = box([((lon - lon0) * k, (lat - lat0) * M_PER_DEG) for lon, lat in pts])
            if not found or found[0] < MIN_AREA:
                continue
            _, x, y, w, d, a = found
            lat_c, lon_c = lat0 + y / M_PER_DEG, lon0 + x / k
            if not (south <= lat_c < north and west <= lon_c < east):
                continue
            clipped = clip_to_land(water, lat_c, lon_c, w, d, math.degrees(a))
            if clipped is None:
                dropped += 1
                continue
            if clipped[2:] != (w, d):
                trimmed += 1
            lat_c, lon_c, w, d = clipped
            if w * d < MIN_AREA:
                continue
            if height:
                h = max(3.0, height)
                measured += 1
            elif floors:
                h = floors * 3 + 1
            else:
                h = default_height(w * d)
            out.append([round(lat_c, 5), round(lon_c, 5), round(w), round(d), round(math.degrees(a)) % 180, round(min(h, MAX_HEIGHT))])
    # Neighbours together, so that the files gzip well.
    out.sort(key=lambda b: (round(b[0], 2), b[1]))
    return out, trimmed, dropped, measured


def main():
    names = sys.argv[1:] or list(REGIONS)
    water = Water(json.load(open("public/data/water.json")))
    total = 0
    for name in names:
        region = REGIONS[name]
        path = fetch(name, *region)
        out, trimmed, dropped, measured = convert(path, region, water)
        target = Path(f"public/data/{name}.json")
        target.write_text(json.dumps(out, separators=(",", ":")))
        total += target.stat().st_size
        print(f"{name}: {len(out)} buildings ({measured} with a measured height), {trimmed} trimmed at the water, "
              f"{dropped} dropped, {target.stat().st_size / 1e6:.2f} MB")
    print(f"total {total / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
