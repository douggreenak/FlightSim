#!/usr/bin/env python3
"""Picks Fairbanks International's buildings, with their real outlines, out of the
OpenStreetMap download that import_buildings.py uses. Data (c) OpenStreetMap contributors, ODbL.

  python3 tools/import_fai.py buildings.json [more.json...]
"""
import json
import math
import sys

from import_buildings_lib import box, elements

CENTRE = (64.8175, -147.8698)
M = 111320
K = M * math.cos(math.radians(CENTRE[0]))


def xy(lat, lon):
    return (lon - CENTRE[1]) * K, (lat - CENTRE[0]) * M


aprons = [xy(*p) for _, path in json.load(open("public/data/aeroway.json"))["aprons"] for p in path]
out = []
for way in elements(sys.argv[1:]):
    tags, geom = way.get("tags", {}), way.get("geometry") or []
    if "building" not in tags or len(geom) < 4:
        continue
    points = [xy(p["lat"], p["lon"]) for p in geom[:-1]]
    cx, cy = (sum(v) / len(points) for v in zip(*points))
    if math.hypot(cx, cy) > 2200:
        continue
    types = (tags.get("aeroway"), tags.get("building"))
    # The charter operators' own "terminals" are sheds with a big door.
    kind = "terminal" if "terminal" in types and "International" in tags.get("name", "") else \
        "hangar" if "hangar" in types or "terminal" in types else "shed"
    if kind == "shed" and min(math.hypot(cx - x, cy - y) for x, y in aprons) > 110:
        continue
    area, x, y, w, d, a = box(points)
    if area < 60:
        continue
    item = {"kind": kind, "ring": [[round(p["lat"], 6), round(p["lon"], 6)] for p in geom[:-1]],
            # Middle, width, depth and the width axis's angle anticlockwise from east.
            "box": [round(CENTRE[0] + y / M, 6), round(CENTRE[1] + x / K, 6), round(w, 1), round(d, 1), round(math.degrees(a), 1)]}
    if tags.get("name"):
        item["name"] = tags["name"]
    out.append(item)
json.dump(out, open("public/data/fai.json", "w"), separators=(",", ":"))
print(len(out), "buildings", {k: sum(o["kind"] == k for o in out) for k in ("terminal", "hangar", "shed")})
