#!/usr/bin/env python3
"""The older route; tools/import_overture.py now makes the files of public/data/ from Overture Maps.

Turns an Overpass download of building outlines into compact boxes.

Query: [out:json];way["building"](64.55,-148.3,64.95,-146.9);out tags geom;
and, for multi-part buildings, [out:json];relation["building"](same);out geom;
For Anchorage the box is (61.05,-150.10,61.30,-149.70); Overpass wants a User-Agent header.
Usage: import_buildings.py [-o out.json] ways.json [relations.json]
(default out: public/data/buildings.json; Anchorage is public/data/buildings-anc.json).
Boxes that reach into a river or lake of public/data/water.json are trimmed back to the bank.
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys

from import_buildings_lib import Water, box, clip_to_land, elements

M_PER_DEG = 111320

args = sys.argv[1:]
target = "public/data/buildings.json"
if args[:1] == ["-o"]:
    target, args = args[1], args[2:]
water = Water(json.load(open("public/data/water.json")))
out = []
trimmed = dropped = 0
for way in elements(args):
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
    centre = (lat0 + y / M_PER_DEG, lon0 + x / k)
    clipped = clip_to_land(water, centre[0], centre[1], w, d, math.degrees(a))
    if clipped is None:
        dropped += 1
        continue
    if clipped[2:] != (w, d):
        trimmed += 1
    lat_c, lon_c, w, d = clipped
    area = w * d
    y, x = (lat_c - lat0) * M_PER_DEG, (lon_c - lon0) * k
    if area < 40:
        continue
    try:
        height = float(way["tags"]["building:levels"]) * 3 + 1
    except (KeyError, ValueError):
        height = 4 if area < 200 else 6 if area < 2000 else 9
    # [lat, lon, width m, depth m, angle of the width axis anticlockwise from east, height m]
    out.append([round(lat0 + y / M_PER_DEG, 5), round(lon0 + x / k, 5), round(w), round(d),
                round(math.degrees(a)) % 180, round(min(height, 60))])
json.dump(out, open(target, "w"), separators=(",", ":"))
print(len(out), "buildings;", trimmed, "trimmed at the water,", dropped, "dropped")
