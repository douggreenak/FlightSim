#!/usr/bin/env python3
"""Turns an Overpass download of the Alaska Railroad and the Trans-Alaska Pipeline into compact lines.

Query: [out:json];(way["railway"="rail"](60.9,-151,68,-141);
way["man_made"="pipeline"]["name"~"Trans.?Alaska",i](60.9,-151,68,-141););out tags geom;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import sys


def packed(points):
    """Latitude and longitude in hundred-thousandths of a degree, the first whole and the rest as steps."""
    line, last = [], (0, 0)
    for lat, lon in points:
        here = (round(lat * 1e5), round(lon * 1e5))
        line += [here[0] - last[0], here[1] - last[1]]
        last = here
    return line


def joined(lines):
    """Ways that meet end to end, where only two meet, made into one route."""
    ends = {}
    for i, line in enumerate(lines):
        for p in (line[0], line[-1]):
            ends.setdefault(p, []).append(i)
    used, routes = set(), []
    for i, line in enumerate(lines):
        if i in used:
            continue
        used.add(i)
        route = list(line)
        for _ in range(2):  # Grow from one end, then turn round and grow from the other.
            while True:
                meeting = ends[route[-1]]
                after = [j for j in meeting if j not in used]
                if len(meeting) != 2 or not after:
                    break
                used.add(after[0])
                step = lines[after[0]]
                route += (step if step[0] == route[-1] else step[::-1])[1:]
            route.reverse()
        routes.append(route)
    return routes


main, side, pipe = [], [], []
for way in json.load(open(sys.argv[1]))["elements"]:
    tags = way["tags"]
    points = [(p["lat"], p["lon"]) for p in way.get("geometry") or []]
    if len(points) < 2:
        continue
    if tags.get("railway") == "rail":
        (side if tags.get("service") else main).append(points)
    elif tags.get("location") != "underground":  # Buried pipe cannot be seen.
        pipe.append(packed(points))
routes = joined(main)
json.dump({"main": [packed(r) for r in routes], "side": [packed(r) for r in side], "pipe": pipe},
          open("public/data/landmarks.json", "w"), separators=(",", ":"))
print(len(routes), "routes,", len(side), "sidings and yard tracks,", len(pipe), "lengths of pipe")
