#!/usr/bin/env python3
"""Picks the road bridges of Fairbanks, Anchorage, Nenana and Big Delta out of OpenStreetMap into public/data/bridges.json.

A bridge is kept if it is a mapped road bridge (motorway to tertiary) at least 45 m long. Each is one way of the map, so a divided
road gives two, one a carriageway. The file is a list of rows [width in metres, latitude, longitude, then steps of latitude and
longitude, all in 1e-5 degrees] like the road files, the width taken from the road's class (see ROAD_WIDTH_M in src/terrain/roads.ts). Downloads are made once into .cache/osm/
(tools/fetch_osm.py). Data (c) OpenStreetMap contributors, ODbL.

  python3 tools/import_bridges.py
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fetch_osm import fetch

# South, west, north, east.
BOXES = {
    "fai": (64.78, -148.05, 64.92, -147.40),
    "anc": (61.05, -150.25, 61.35, -149.55),
    "nenana": (64.54, -149.15, 64.60, -149.00),
    "delta": (64.13, -145.95, 64.19, -145.80),
}
WIDTH = {"motorway": 14, "trunk": 13, "primary": 12, "secondary": 10, "tertiary": 8.5}
MIN_LENGTH = 45

out = []
for name, (s, w, n, e) in BOXES.items():
    query = f'[out:json][timeout:120];way["bridge"]["bridge"!="no"]["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"]({s},{w},{n},{e});out tags geom;'
    data = json.load(open(fetch("bridges-" + name, query)))
    for el in data["elements"]:
        geom = el.get("geometry") or []
        tags = el.get("tags", {})
        if len(geom) < 2:
            continue
        a, b = geom[0], geom[-1]
        k = 111320 * math.cos(math.radians(a["lat"]))
        length = math.hypot((b["lon"] - a["lon"]) * k, (b["lat"] - a["lat"]) * 111320)
        if length < MIN_LENGTH:
            continue
        row, last = [WIDTH[tags["highway"]]], (0, 0)
        for p in geom:
            at = (round(p["lat"] * 1e5), round(p["lon"] * 1e5))
            row += [at[0] - last[0], at[1] - last[1]]
            last = at
        out.append(row)
out.sort(key=lambda r: (r[1], r[2]))
json.dump(out, open(os.path.join(HERE, "..", "public", "data", "bridges.json"), "w"), separators=(",", ":"))
print(len(out), "bridges")
