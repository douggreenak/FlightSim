#!/usr/bin/env python3
"""Turns an Overpass download of rivers and lakes into compact outlines.

Queries (ways first, then relations, which lose their members if only tags are asked for):
[out:json];(way["natural"="water"](63.9,-150.2,65.3,-145.8);way["waterway"="riverbank"](same););out tags geom;
[out:json];relation["natural"="water"](63.9,-150.2,65.3,-145.8);out geom;
Usage: import_water.py ways.json relations.json
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys


def stitch(ways):
    """Joins ways end to end into closed rings."""
    rings, open_ = [], [w[:] for w in ways if len(w) > 1]
    while open_:
        ring = open_.pop()
        while ring[0] != ring[-1]:
            for i, w in enumerate(open_):
                if w[0] == ring[-1]:
                    ring += open_.pop(i)[1:]
                    break
                if w[-1] == ring[-1]:
                    ring += open_.pop(i)[::-1][1:]
                    break
            else:
                break  # The rest of the outline lies outside the download.
        rings.append(ring)
    return rings


def simplify(points, tolerance=5.0):
    """Douglas-Peucker, with the tolerance in metres."""
    if len(points) < 5:
        return points
    k = 111320 * math.cos(math.radians(points[0][0]))
    xy = [(p[1] * k, p[0] * 111320) for p in points]
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        ax, ay = xy[a]
        dx, dy = xy[b][0] - ax, xy[b][1] - ay
        length = math.hypot(dx, dy)
        worst, at = 0.0, None
        for i in range(a + 1, b):
            px, py = xy[i][0] - ax, xy[i][1] - ay
            d = abs(px * dy - py * dx) / length if length else math.hypot(px, py)
            if d > worst:
                worst, at = d, i
        if at is not None and worst > tolerance:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def line(geometry):
    return [(p["lat"], p["lon"]) for p in geometry if p]


bodies = []
# A relation named in both files is taken from the later one.
elements = {(e["type"], e["id"]): e for path in sys.argv[1:] for e in json.load(open(path))["elements"]}
for e in elements.values():
    if e["type"] == "way":
        rings = [line(e.get("geometry", []))]
    else:
        parts = {"outer": [], "inner": []}
        for m in e.get("members", []):
            if m["type"] == "way" and m.get("geometry"):
                parts["inner" if m.get("role") == "inner" else "outer"].append(line(m["geometry"]))
        rings = stitch(parts["outer"]) + stitch(parts["inner"])
    out = []
    for ring in rings:
        ring = simplify(ring)
        if len(ring) >= 4:
            out.append([round(v, 5) for p in ring for v in p])
    if out:
        bodies.append(out)
json.dump(bodies, open("public/data/water.json", "w"), separators=(",", ":"))
print(len(bodies), "bodies of water")
