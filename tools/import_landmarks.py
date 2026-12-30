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


rail, pipe = [], []
for way in json.load(open(sys.argv[1]))["elements"]:
    tags = way["tags"]
    points = [(p["lat"], p["lon"]) for p in way.get("geometry") or []]
    if len(points) < 2:
        continue
    if tags.get("railway") == "rail":
        rail.append(packed(points))
    elif tags.get("location") != "underground":  # Buried pipe cannot be seen.
        pipe.append(packed(points))
json.dump({"rail": rail, "pipe": pipe}, open("public/data/landmarks.json", "w"), separators=(",", ":"))
print(len(rail), "lengths of track,", len(pipe), "of pipe")
