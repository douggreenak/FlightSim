#!/usr/bin/env python3
"""Picks the airport buildings of Anchorage, Merrill Field, Bettles and Fort Yukon out of
OpenStreetMap, in the format of public/data/fai.json, into public/data/fields.json.

A building is kept if the map calls it a hangar or terminal, or if it stands within 120 m of the
field's aprons and taxiways. Downloads are made once into .cache/osm/ (tools/fetch_osm.py).
Data (c) OpenStreetMap contributors, ODbL.

  python3 tools/import_fields.py
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fetch_osm import fetch
from import_buildings_lib import box, elements

M = 111320
# Field id (as in airports.json), centre, the box to download (south, west, north, east) and how many buildings at most.
FIELDS = {
    "ANC": ((61.1700, -149.9950), (61.12, -150.12, 61.23, -149.90), 160),
    "MRI": ((61.2135, -149.8400), (61.195, -149.88, 61.23, -149.80), 120),
    "BTT": ((66.9100, -151.5300), (66.88, -151.56, 66.93, -151.48), 40),
    "FYU": ((66.5720, -145.2480), (66.55, -145.29, 66.59, -145.21), 40),
}
REACH = 120

aeroway = json.load(open(os.path.join(HERE, "..", "public", "data", "aeroway.json")))
out = {"fields": []}
for fid, (centre, (s, w, n, e), most) in FIELDS.items():
    k = M * math.cos(math.radians(centre[0]))

    def xy(lat, lon):
        return (lon - centre[1]) * k, (lat - centre[0]) * M

    query = (f'[out:json][timeout:120];(way["building"]({s},{w},{n},{e});way["aeroway"~"hangar|terminal"]({s},{w},{n},{e});'
             f'relation["building"]({s},{w},{n},{e}););out tags geom;')
    path = fetch("fields-" + fid, query)
    # Pavement near the field, as points every ~20 m.
    paving = []
    rings = [p for _, p in aeroway["aprons"]] + [p for _, p, *_ in aeroway["taxiways"]]
    for pts in rings:
        flat = [xy(*p) for p in pts]
        if not any(math.hypot(x, y) < 4500 for x, y in flat):
            continue
        for (ax, ay), (bx, by) in zip(flat, flat[1:]):
            steps = max(1, int(math.hypot(bx - ax, by - ay) / 20))
            paving += [(ax + (bx - ax) * i / steps, ay + (by - ay) * i / steps) for i in range(steps)]
    found = []
    for way in elements([path]):
        tags, geom = way.get("tags", {}), way.get("geometry") or []
        if "building" not in tags and "aeroway" not in tags or len(geom) < 4:
            continue
        points = [xy(p["lat"], p["lon"]) for p in geom[:-1]]
        cx, cy = (sum(v) / len(points) for v in zip(*points))
        types = (tags.get("aeroway"), tags.get("building"))
        marked = "hangar" in types or "terminal" in types
        if not marked and min((math.hypot(cx - x, cy - y) for x, y in paving), default=1e9) > REACH:
            continue
        area, x, y, wd, d, a = box(points)
        if area < 60:
            continue
        kind = "terminal" if "terminal" in types else "hangar" if "hangar" in types else "shed"
        item = {"kind": kind, "ring": [[round(p["lat"], 5), round(p["lon"], 5)] for p in geom[:-1]],
                "box": [round(centre[0] + y / M, 5), round(centre[1] + x / k, 5), round(wd, 1), round(d, 1), round(math.degrees(a), 1)]}
        if tags.get("name") and kind != "shed":
            item["name"] = tags["name"]
        found.append((area, item))
    found.sort(key=lambda t: -t[0])
    kept = [item for _, item in found[:most]]
    out["fields"].append({"id": fid, "buildings": kept})
    print(fid, len(kept), "buildings of", len(found), {kd: sum(b["kind"] == kd for b in kept) for kd in ("terminal", "hangar", "shed")})
json.dump(out, open(os.path.join(HERE, "..", "public", "data", "fields.json"), "w"), separators=(",", ":"))
