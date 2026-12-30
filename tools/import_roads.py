#!/usr/bin/env python3
"""Turns an Overpass download of roads into compact lines, to paint on the ground and light at night.

Query: [out:json];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential)$"]
(60.9,-150.6,65.1,-145.4);out tags geom;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys

RANKS = ["motorway", "trunk", "primary", "secondary", "tertiary", "residential"]


def simplify(points, tolerance=3.0):
    """Douglas-Peucker, with the tolerance in metres."""
    if len(points) < 3:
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


# Each road: its rank, then latitude and longitude in hundred-thousandths of a degree,
# the first pair whole and the rest as steps from the pair before.
roads = []
for way in json.load(open(sys.argv[1]))["elements"]:
    points = simplify([(p["lat"], p["lon"]) for p in way.get("geometry") or []])
    if len(points) < 2:
        continue
    road, last = [RANKS.index(way["tags"]["highway"])], (0, 0)
    for lat, lon in points:
        here = (round(lat * 1e5), round(lon * 1e5))
        road += [here[0] - last[0], here[1] - last[1]]
        last = here
    roads.append(road)
json.dump(roads, open("public/data/roads.json", "w"), separators=(",", ":"))
print(len(roads), "roads")
