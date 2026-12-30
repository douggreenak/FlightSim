#!/usr/bin/env python3
"""Turns an Overpass download of roads into the positions of street lights.

Query: [out:json];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential)$"]
(60.9,-150.6,65.1,-145.4);out tags geom;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys

# Metres between lamps, and 1 for the orange lamps of main roads.
ROADS = {"motorway": (60, 1), "trunk": (70, 1), "primary": (70, 1), "secondary": (80, 1), "tertiary": (100, 0), "residential": (110, 0)}
CELL = 0.05  # Degrees of latitude; cells are twice as wide in longitude.

cells, taken = {}, set()
for way in json.load(open(sys.argv[1]))["elements"]:
    spacing, main = ROADS[way["tags"]["highway"]]
    points = way.get("geometry") or []
    due = spacing / 2
    for a, b in zip(points, points[1:]):
        metres = math.hypot((b["lat"] - a["lat"]) * 111320, (b["lon"] - a["lon"]) * 111320 * math.cos(math.radians(a["lat"])))
        while due <= metres:
            t = due / metres
            lat, lon = a["lat"] + (b["lat"] - a["lat"]) * t, a["lon"] + (b["lon"] - a["lon"]) * t
            due += spacing
            near = (round(lat / 0.0003), round(lon / 0.0007))  # One lamp is enough at a junction.
            if near in taken:
                continue
            taken.add(near)
            i, j = math.floor(lat / CELL), math.floor(lon / (CELL * 2))
            # Offsets from the cell's corner, in hundred-thousandths of a degree.
            cells.setdefault(f"{i},{j}", []).extend((round((lat - i * CELL) * 1e5), round((lon - j * CELL * 2) * 1e5), main))
        due -= metres
json.dump({"cell": CELL, "cells": cells}, open("public/data/lights.json", "w"), separators=(",", ":"))
print(len(cells), "cells,", len(taken), "lamps")
