#!/usr/bin/env python3
"""Turns an Overpass download of airport pavement into a compact file.

Query: [out:json];(way["aeroway"~"^(taxiway|apron|taxilane)$"](59,-153,68,-141);
node["aeroway"="windsock"](59,-153,68,-141););out tags geom;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import sys

LOOSE = {"unpaved", "gravel", "dirt", "grass", "ground", "earth", "sand"}

out = {"taxiways": [], "aprons": [], "windsocks": []}
for e in json.load(open(sys.argv[1]))["elements"]:
    tags = e.get("tags", {})
    kind = tags.get("aeroway")
    if e["type"] == "node":
        if kind == "windsock":
            out["windsocks"].append([round(e["lat"], 5), round(e["lon"], 5)])
        continue
    points = [[round(p["lat"], 5), round(p["lon"], 5)] for p in e.get("geometry") or []]
    loose = int(tags.get("surface") in LOOSE)
    if kind == "apron" and len(points) >= 4:
        out["aprons"].append([loose, points])
    elif len(points) >= 2:
        out["taxiways"].append([loose, points])
json.dump(out, open("public/data/aeroway.json", "w"), separators=(",", ":"))
print({k: len(v) for k, v in out.items()})
