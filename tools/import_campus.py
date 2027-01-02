#!/usr/bin/env python3
"""Picks the University of Alaska Fairbanks campus buildings that are not plain rectangles
(or are famous) out of an Overpass download, keeping their real outlines.
Data (c) OpenStreetMap contributors, ODbL.

Query (once; keep the answer in .cache/uaf.json; curl --data-urlencode 'data=...' https://overpass-api.de/api/interpreter):
  [out:json][timeout:60];way["building"](64.850,-147.870,64.870,-147.815);out tags geom;

  python3 tools/import_campus.py .cache/uaf.json
"""
import json
import math
import sys

from import_buildings_lib import box, elements

M = 111320
FAMOUS = {"University of Alaska Museum of the North", "Rasmuson Library", "Patty Center", "Student Recreation Center",
          "Patty Ice Arena", "Fine Arts Complex and Regents Great Hall", "West Valley High School",
          # The Geophysical Institute's seven floors, with its rooftop mast (drawn in campus.ts).
          "Elvey Building"}


def area(points):
    return abs(sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(points, points[1:] + points[:1]))) / 2


def simplify(points, tolerance=0.6):
    """Drops corners that hardly bend."""
    out = []
    n = len(points)
    for i in range(n):
        a, b, c = points[i - 1], points[i], points[(i + 1) % n]
        cross = abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]))
        if cross / max(1e-6, math.dist(a, c)) > tolerance:
            out.append(b)
    return out


out = []
for way in elements(sys.argv[1:]):
    tags, geom = way.get("tags", {}), way.get("geometry") or []
    if "building" not in tags or "name" not in tags or len(geom) < 5:
        continue
    lat0, lon0 = geom[0]["lat"], geom[0]["lon"]
    k = M * math.cos(math.radians(lat0))
    pts = [((p["lon"] - lon0) * k, (p["lat"] - lat0) * M) for p in geom[:-1]]
    a = area(pts)
    found = box(pts + pts[:1])
    if a < 150 or not found:
        continue
    fill = a / found[0]
    if fill > 0.93 and tags["name"] not in FAMOUS:
        continue
    pts = simplify(pts)
    if len(pts) < 4:
        continue
    ring = []
    for x, y in pts:
        ring += [round(lat0 + y / M, 6), round(lon0 + x / k, 6)]
    try:
        levels = float(tags["building:levels"])
    except (KeyError, ValueError):
        levels = 0
    entry = {"name": tags["name"], "kind": tags["building"], "levels": levels, "ring": ring}
    # What the mappers say of the look: wall and roof colour (a colour name or #rrggbb) and roof shape. Kept only when
    # tagged (few buildings are: at the last import none on the campus), and read by src/terrain/campus.ts.
    for tag, key in (("building:colour", "colour"), ("building:color", "colour"), ("roof:colour", "roofColour"), ("roof:color", "roofColour"), ("roof:shape", "roofShape")):
        if tag in tags and key not in entry:
            entry[key] = tags[tag].strip().lower()
    out.append(entry)
out.sort(key=lambda b: b["name"])
json.dump(out, open("public/data/campus.json", "w"), separators=(",", ":"))
print(len(out), "campus buildings")
for b in out:
    print(" ", b["name"], len(b["ring"]) // 2)
