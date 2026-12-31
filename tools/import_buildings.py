#!/usr/bin/env python3
"""Turns an Overpass download of building outlines into compact boxes.

Query: [out:json];way["building"](64.55,-148.3,64.95,-146.9);out tags geom;
and, for multi-part buildings, [out:json];relation["building"](same);out geom;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys

from import_buildings_lib import box, elements

M_PER_DEG = 111320


out = []
for way in elements(sys.argv[1:]):
    geom = way.get("geometry") or []
    if "building" not in way.get("tags", {}):
        continue
    if len(geom) < 4:
        continue
    lat0, lon0 = geom[0]["lat"], geom[0]["lon"]
    k = M_PER_DEG * math.cos(math.radians(lat0))
    found = box([((p["lon"] - lon0) * k, (p["lat"] - lat0) * M_PER_DEG) for p in geom])
    if not found or found[0] < 40:
        continue
    area, x, y, w, d, a = found
    try:
        height = float(way["tags"]["building:levels"]) * 3 + 1
    except (KeyError, ValueError):
        height = 4 if area < 200 else 6 if area < 2000 else 9
    # [lat, lon, width m, depth m, angle of the width axis anticlockwise from east, height m]
    out.append([round(lat0 + y / M_PER_DEG, 5), round(lon0 + x / k, 5), round(w), round(d),
                round(math.degrees(a)) % 180, round(min(height, 60))])
json.dump(out, open("public/data/buildings.json", "w"), separators=(",", ":"))
print(len(out), "buildings")
