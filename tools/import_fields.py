#!/usr/bin/env python3
"""Picks the airport buildings of Anchorage, Merrill Field, Bettles, Fort Yukon, Nenana and Delta Junction out of
OpenStreetMap, in the format of public/data/fai.json, into public/data/fields.json.

A building is kept if the map calls it a hangar or terminal, or if it stands within 120 m of the
field's aprons and taxiways. Downloads are made once into .cache/osm/ (tools/fetch_osm.py).
Each field also gets a "fuel" list of [lat, lon, heading]: one self-serve fuel stand (tank, pump and sign) beside the apron,
put by this script where the apron edge comes nearest to the field's buildings. It is not surveyed, only put where a field like
it would have one (the map has no fuel point for these fields), and the sim draws it for the small fields (BTT, FYU, ENN, D66).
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
    "ENN": ((64.5488, -149.0745), (64.52, -149.12, 64.58, -149.03), 40),
    "D66": ((64.0501, -145.7225), (64.03, -145.76, 64.07, -145.68), 40),
    # Eielson's hangars are drawn by military.ts; this gives it the fuel farm and a stand on the civil side.
    "EIL": ((64.6656, -147.1014), (64.62, -147.20, 64.71, -147.00), 0),
}
TANKS_REACH = 2200
# Fields that get a fuel stand (the big ones have their own fuel farms and fuelling in the map's buildings).
FUEL = ("BTT", "FYU", "ENN", "D66", "EIL")
REACH = 120

aeroway = json.load(open(os.path.join(HERE, "..", "public", "data", "aeroway.json")))
out = {"fields": []}
for fid, (centre, (s, w, n, e), most) in FIELDS.items():
    k = M * math.cos(math.radians(centre[0]))

    def xy(lat, lon):
        return (lon - centre[1]) * k, (lat - centre[0]) * M

    query = (f'[out:json][timeout:120];(way["building"]({s},{w},{n},{e});way["aeroway"~"hangar|terminal"]({s},{w},{n},{e});'
             f'relation["building"]({s},{w},{n},{e}););out tags geom;')
    path = fetch("fields-" + fid, query) if most else None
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
    for way in (elements([path]) if path else []):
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
    field = {"id": fid, "buildings": kept}
    if fid in FUEL:
        # Storage tanks the map has near the field (a fuel farm, a power plant's tanks): [lat, lon, radius m], biggest first.
        tq = f'[out:json][timeout:120];nwr["man_made"="storage_tank"]({s},{w},{n},{e});out tags geom center;'
        tanks = []
        for el in json.load(open(fetch("tanks-" + fid, tq)))["elements"]:
            c = el.get("center") or ({"lat": el["lat"], "lon": el["lon"]} if "lat" in el else None)
            if not c:
                continue
            x, y = xy(c["lat"], c["lon"])
            if math.hypot(x, y) > TANKS_REACH:
                continue
            geom = el.get("geometry") or []
            radius = 3.0
            if len(geom) > 3:
                pts = [xy(p["lat"], p["lon"]) for p in geom[:-1]]
                radius = max(1.5, min(20.0, math.sqrt(abs(sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(pts, pts[1:] + pts[:1]))) / 2 / math.pi)))
            tanks.append([round(c["lat"], 5), round(c["lon"], 5), round(radius, 1)])
        tanks.sort(key=lambda t: -t[2])
        if tanks:
            field["tanks"] = tanks[:24]
    if fid in FUEL:
        # The apron ring nearest the field's middle, and on it the vertex nearest the buildings (or the apron's middle).
        aprons = []
        for pts in (p for _, p in aeroway["aprons"]):
            flat = [xy(*p) for p in pts]
            near = min((math.hypot(x, y) for x, y in flat), default=1e9)
            if near < 1500 and len(flat) >= 3:
                aprons.append((near, flat))
        if aprons:
            flat = min(aprons, key=lambda t: t[0])[1]
            mx, my = sum(x for x, _ in flat) / len(flat), sum(y for _, y in flat) / len(flat)
            cands = [(b["box"][1] - centre[1]) * k for b in kept[:6]], [(b["box"][0] - centre[0]) * M for b in kept[:6]]
            goal = (sum(cands[0]) / len(kept[:6]), sum(cands[1]) / len(kept[:6])) if kept else (mx, my)
            vx, vy = min(flat, key=lambda p: math.hypot(p[0] - goal[0], p[1] - goal[1]))
            # Eight metres outside the apron's edge, facing the apron.
            d = math.hypot(vx - mx, vy - my) or 1
            px, py = vx + (vx - mx) / d * 8, vy + (vy - my) / d * 8
            heading = (math.degrees(math.atan2(mx - px, my - py)) + 360) % 360
            field["fuel"] = [[round(centre[0] + py / M, 5), round(centre[1] + px / k, 5), round(heading)]]
    out["fields"].append(field)
    print(fid, len(kept), "buildings of", len(found), {kd: sum(b["kind"] == kd for b in kept) for kd in ("terminal", "hangar", "shed")})
json.dump(out, open(os.path.join(HERE, "..", "public", "data", "fields.json"), "w"), separators=(",", ":"))
