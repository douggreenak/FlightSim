#!/usr/bin/env python3
"""Trims the boxes of a buildings file that reach into a river or lake, back to the bank.

For when the Overpass download is not at hand; import_buildings.py does the same as it goes.
Usage (from the repository root): clip_buildings.py [buildings.json]
"""
import json
import sys

from import_buildings_lib import Water, clip_to_land

path = sys.argv[1] if len(sys.argv) > 1 else "public/data/buildings.json"
water = Water(json.load(open("public/data/water.json")))
out, trimmed, dropped = [], 0, 0
for lat, lon, w, d, angle, height in json.load(open(path)):
    clipped = clip_to_land(water, lat, lon, w, d, angle)
    if clipped is None or (clipped[2:] != (w, d) and clipped[2] * clipped[3] < 40):
        dropped += 1
        print("dropped", lat, lon, w, d)
        continue
    if clipped[2:] != (w, d):
        trimmed += 1
        print("trimmed", lat, lon, w, d, "->", round(clipped[2]), round(clipped[3]))
    out.append([round(clipped[0], 5), round(clipped[1], 5), round(clipped[2]), round(clipped[3]), angle, height])
json.dump(out, open(path, "w"), separators=(",", ":"))
print(len(out), "buildings;", trimmed, "trimmed,", dropped, "dropped")
