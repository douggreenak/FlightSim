#!/usr/bin/env python3
"""Writes public/data/campus-park.json: the outline of Troth Yeddha' Park on the University of Alaska Fairbanks campus and the
footpaths that cross it, from OpenStreetMap. Data (c) OpenStreetMap contributors, ODbL. About 2 KB.

Two Overpass queries, once each (keep the answers in .cache/; the tool never downloads):
  .cache/uaf-park.json:
    [out:json][timeout:60];(way["leisure"="park"](64.85,-147.87,64.87,-147.82););out tags geom;
  .cache/uaf-park-paths.json:
    [out:json][timeout:60];(way["highway"~"footway|path|pedestrian|steps"](64.8575,-147.8420,64.8600,-147.8365););out tags geom;
  (curl -A 'some-client-name' --data-urlencode 'data=...' https://overpass-api.de/api/interpreter; the server answers 406 to a request with no User-Agent)

  python3 tools/import_campus_park.py .cache/uaf-park.json .cache/uaf-park-paths.json
"""
import json
import math
import sys

M = 111320
NAME = "Troth Yeddha' Park"


def simplify(points, tolerance=0.8):
    """Douglas-Peucker on [lat, lon] in metres."""
    if len(points) < 3:
        return points
    lat0 = points[0][0]
    k = M * math.cos(math.radians(lat0))
    xy = [((p[1] - points[0][1]) * k, (p[0] - lat0) * M) for p in points]

    def walk(lo, hi):
        ax, ay = xy[lo]
        bx, by = xy[hi]
        length = math.hypot(bx - ax, by - ay) or 1e-9
        worst, at = 0, -1
        for i in range(lo + 1, hi):
            d = abs((bx - ax) * (ay - xy[i][1]) - (ax - xy[i][0]) * (by - ay)) / length
            if d > worst:
                worst, at = d, i
        if worst <= tolerance:
            return [lo, hi]
        left = walk(lo, at)
        return left[:-1] + walk(at, hi)

    keep = walk(0, len(points) - 1)
    return [points[i] for i in keep]


def flat(points):
    out = []
    for p in points:
        out += [round(p[0], 6), round(p[1], 6)]
    return out


park = None
for e in json.load(open(sys.argv[1]))["elements"]:
    if e.get("tags", {}).get("name") == NAME and e.get("geometry"):
        park = [[p["lat"], p["lon"]] for p in e["geometry"]][:-1]
if not park:
    sys.exit("no " + NAME)
south, north = min(p[0] for p in park) - 0.0004, max(p[0] for p in park) + 0.0004
west, east = min(p[1] for p in park) - 0.0006, max(p[1] for p in park) + 0.0006
paths = []
for e in json.load(open(sys.argv[2]))["elements"]:
    tags = e.get("tags", {})
    if "highway" not in tags or not e.get("geometry"):
        continue
    pts = [[p["lat"], p["lon"]] for p in e["geometry"]]
    if not any(south < p[0] < north and west < p[1] < east for p in pts) or len(pts) < 2:
        continue
    paved = tags.get("surface") in ("paved", "concrete", "asphalt") or tags["highway"] in ("pedestrian", "steps")
    # Width in metres: a wide paved walk, a narrow dirt track.
    paths.append({"paved": paved, "w": 3.0 if tags["highway"] == "pedestrian" else 2.4 if paved else 1.4, "line": flat(simplify(pts))})
out = {"parks": [{"name": NAME, "ring": flat(simplify(park, 1.5)), "paths": paths}]}
json.dump(out, open("public/data/campus-park.json", "w"), separators=(",", ":"))
print(len(paths), "paths;", len(json.dumps(out, separators=(",", ":"))), "bytes")
