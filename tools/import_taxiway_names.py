#!/usr/bin/env python3
"""Adds each taxiway's letter to public/data/aeroway.json, for the signs beside the hold-short lines.

Reads the taxiways that OpenStreetMap names (ref=A, B, ...), downloaded once into .cache/osm/ by
tools/fetch_osm.py, and writes the name as the third item of the matching entry: [loose, path, "A"].
A way matches the entry that begins and ends at the same two points (to 5 decimals).
Safe to run again. Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_osm import fetch

path = fetch("taxiway-refs", '[out:json][timeout:120];way["aeroway"="taxiway"]["ref"](59,-153,68,-141);out tags geom;')
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "data", "aeroway.json")
data = json.load(open(DATA))


def key(points):
    a, b = (tuple(round(v, 5) for v in p) for p in (points[0], points[-1]))
    return (a, b)


index = {}
for item in data["taxiways"]:
    del item[2:]
    index.setdefault(key(item[1]), []).append(item)
    index.setdefault(key(item[1][::-1]), []).append(item)

named = 0
for e in json.load(open(path))["elements"]:
    geom = [[p["lat"], p["lon"]] for p in e.get("geometry") or []]
    ref = e["tags"]["ref"].strip().upper()
    if len(geom) < 2 or not ref or len(ref) > 3:
        continue
    for item in index.get(key(geom), []):
        if len(item) == 2:
            item.append(ref)
            named += 1
json.dump(data, open(DATA, "w"), separators=(",", ":"))
print(named, "of", len(data["taxiways"]), "taxiways named")
