#!/usr/bin/env python3
"""Turns an Overpass download of building outlines into compact boxes.

Query: [out:json];way["building"](64.55,-148.3,64.95,-146.9);out tags geom;
and, for multi-part buildings, [out:json];relation["building"](same);out geom;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import math
import sys

M_PER_DEG = 111320


def elements(paths):
    """Every element of the downloads, a multi-part one (which needs "out geom") as each of its outlines."""
    for path in paths:
        for e in json.load(open(path))["elements"]:
            if e["type"] != "relation":
                yield e
                continue
            # The outline is split into pieces: join them end to end.
            pieces = [m["geometry"] for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
            while pieces:
                ring = list(pieces.pop())
                while ring[0] != ring[-1]:
                    for i, piece in enumerate(pieces):
                        if piece[0] == ring[-1] or piece[-1] == ring[-1]:
                            next_ = pieces.pop(i)
                            ring += next_[1:] if next_[0] == ring[-1] else next_[::-1][1:]
                            break
                    else:
                        break  # The rest lies outside the download.
                if ring[0] == ring[-1]:
                    yield {"type": "way", "tags": e.get("tags", {}), "geometry": ring}


def box(points):
    """Smallest rectangle round the outline that lines up with one of its walls."""
    best = None
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        if (ax, ay) == (bx, by):
            continue
        a = math.atan2(by - ay, bx - ax)
        c, s = math.cos(a), math.sin(a)
        us = [x * c + y * s for x, y in points]
        vs = [-x * s + y * c for x, y in points]
        w, d = max(us) - min(us), max(vs) - min(vs)
        if best is None or w * d < best[0]:
            u, v = (max(us) + min(us)) / 2, (max(vs) + min(vs)) / 2
            best = (w * d, u * c - v * s, u * s + v * c, w, d, a)
    return best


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
