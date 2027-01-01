#!/usr/bin/env python3
"""Gates, jet bridges and terminal outlines of Fairbanks International and Ted Stevens Anchorage
International out of OpenStreetMap, into public/data/gates.json. Read by src/terrain/gates.ts.

  python3 tools/import_gates.py

Downloads are made once each into .cache/osm/ (tools/fetch_osm.py). Data (c) OpenStreetMap contributors, ODbL.

For every gate with a jet bridge the file holds the bridge from the terminal wall to the aircraft door (lat, lon
points), the heading the aircraft stands at (nose toward the terminal, from the parking position drawn in the
map where there is one, else along the bridge's last reach), the gate number and whether an aircraft stands
there. Anchorage's concourses and terminals come as outlines with a storey count.
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fetch_osm import fetch
from import_buildings_lib import elements

M = 111320

AIRPORTS = {
    # id: (centre, south, west, north, east, gates with an aircraft at them, the gate to start at, if any)
    "FAI": ((64.8170, -147.8670), (64.80, -147.90, 64.84, -147.83), ["1", "3"], "4"),
    "ANC": ((61.1750, -149.9830), (61.15, -150.08, 61.20, -149.95), ["A-13", "B-3", "B-7", "C-2", "C-5", "C-8", "N-2", "N-5"], "B-5"),
}


def pieces(id_, box):
    s, w, n, e = box
    gates = fetch(id_.lower() + "-gates" if id_ == "ANC" else "fai-gates",
                  f'[out:json][timeout:120];(nwr["aeroway"~"gate|parking_position|jet_bridge|terminal|helipad"]({s},{w},{n},{e});'
                  f'nwr["building"~"terminal"]({s},{w},{n},{e}););out tags geom;')
    rings = fetch(id_.lower() + "-terminals", f'[out:json][timeout:120];(rel["aeroway"="terminal"]({s},{w},{n},{e});way["aeroway"="terminal"]({s},{w},{n},{e}););out geom;')
    return gates, rings


def build(id_, centre, box, occupied, start):
    k = M * math.cos(math.radians(centre[0]))

    def xy(lat, lon):
        return ((lon - centre[1]) * k, (lat - centre[0]) * M)

    gates_path, rings_path = pieces(id_, box)
    data = json.load(open(gates_path))["elements"]
    terminals = []
    for way in elements([rings_path]):
        tags, geom = way.get("tags", {}), way["geometry"]
        if len(geom) < 4 or tags.get("building") in ("warehouse",):
            continue
        xs = [xy(p["lat"], p["lon"]) for p in geom]
        w = max(x for x, _ in xs) - min(x for x, _ in xs)
        h = max(y for _, y in xs) - min(y for _, y in xs)
        # The airline offices and cargo sheds of the field are in fields.json already.
        if "Concourse" not in tags.get("name", "") and "Terminal" not in tags.get("name", "") and "International" not in tags.get("name", ""):
            continue
        if tags.get("name", "") in ("Atlas Air Inc", "UPS Terminal", "Reeve Air Alaska"):
            continue
        terminals.append({"name": tags.get("name", ""), "ring": [[round(p["lat"], 6), round(p["lon"], 6)] for p in geom[:-1]],
                          "levels": int(tags.get("building:levels", "0") or 0), "size": [round(w), round(h)]})

    def inside(x, y, ring):
        odd = False
        for i in range(len(ring)):
            a, b = ring[i], ring[i - 1]
            if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
                odd = not odd
        return odd

    def edge_distance(x, y, ring):
        best = 1e9
        for i in range(len(ring)):
            (ax, ay), (bx, by) = ring[i - 1], ring[i]
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
            best = min(best, math.hypot(ax + dx * t - x, ay + dy * t - y))
        return best

    solids = [[xy(*p) for p in t["ring"]] for t in terminals]

    def depth(x, y):
        """How far inside a terminal (positive) or outside (negative) a place is."""
        out = -1e9
        for ring in solids:
            d = edge_distance(x, y, ring)
            out = max(out, d if inside(x, y, ring) else -d)
        return out

    nodes = [(e["tags"].get("ref", ""), *xy(e["lat"], e["lon"])) for e in data if e["type"] == "node" and e["tags"].get("aeroway") == "gate"]
    stands = {}
    for e in data:
        t = e["tags"]
        if e["type"] == "way" and t.get("aeroway") == "parking_position" and t.get("ref") and len(e["geometry"]) >= 2:
            stands[t["ref"]] = [xy(p["lat"], p["lon"]) for p in e["geometry"]]
    bridges = []
    for e in data:
        t = e["tags"]
        if e["type"] == "way" and t.get("aeroway") == "jet_bridge" and len(e["geometry"]) >= 2:
            pts = [xy(p["lat"], p["lon"]) for p in e["geometry"]]
            # Wall end first: the end that lies deeper inside the terminal (or nearer to it).
            if depth(*pts[-1]) > depth(*pts[0]):
                pts.reverse()
            bridges.append((t.get("ref", ""), pts))

    out = []
    used = set()
    for ref, pts in bridges:
        cab = pts[-1]
        # The gate it serves: by the bridge's own reference (N3 is gate N-3), else the nearest gate node to either end.
        name = None
        for g, _, _ in nodes:
            if g.replace("-", "") == ref and ref:
                name = g
        if name is None:
            near = min(nodes, key=lambda g: min(math.hypot(g[1] - p[0], g[2] - p[1]) for p in (pts[0], pts[-1])), default=None)
            if near and min(math.hypot(near[1] - p[0], near[2] - p[1]) for p in (pts[0], pts[-1])) < 25:
                name = near[0]
        if not name or name in used:
            continue
        used.add(name)
        # Heading of the aircraft: nose toward the terminal, along the parking position drawn in the map,
        # otherwise along the last reach of the bridge.
        last = next(((pts[i][0] - pts[i + 1][0], pts[i][1] - pts[i + 1][1]) for i in range(len(pts) - 2, -1, -1)
                     if math.hypot(pts[i][0] - pts[i + 1][0], pts[i][1] - pts[i + 1][1]) > 6), (pts[0][0] - cab[0], pts[0][1] - cab[1]))
        head = math.degrees(math.atan2(last[0], last[1])) % 360
        source = "bridge"
        if name in stands:
            s = stands[name]
            axis = (s[-1][0] - s[0][0], s[-1][1] - s[0][1])
            toward = (pts[0][0] - cab[0], pts[0][1] - cab[1])
            if axis[0] * toward[0] + axis[1] * toward[1] < 0:
                axis = (-axis[0], -axis[1])
            head = math.degrees(math.atan2(axis[0], axis[1])) % 360
            source = "stand"
        item = {"ref": name, "bridge": [[round(centre[0] + y / M, 6), round(centre[1] + x / k, 6)] for x, y in pts], "head": round(head, 1)}
        if name in occupied:
            item["occupied"] = 1
        if name == start:
            item["start"] = 1
        out.append(item)
        print(id_, name, "bridge points", len(pts), "length", round(sum(math.hypot(a[0] - b[0], a[1] - b[1]) for a, b in zip(pts, pts[1:]))),
              "head", round(head), source, "deep", round(depth(*pts[0])), round(depth(*cab)))
    out.sort(key=lambda g: g["ref"])
    # Gates served by bus or stairs: a number on the apron and no bridge.
    bare = [{"ref": g, "at": [round(centre[0] + y / M, 6), round(centre[1] + x / k, 6)]} for g, x, y in nodes if g not in used and len(g) <= 4 and g[0] in "ABCLN"]
    return {"gates": out, "bare": bare, "terminals": terminals}


if __name__ == "__main__":
    result = {"source": "OpenStreetMap contributors, ODbL"}
    for id_, (centre, box, occupied, start) in AIRPORTS.items():
        result[id_] = build(id_, centre, box, occupied, start)
        print(id_, len(result[id_]["gates"]), "gates with bridges,", len(result[id_]["bare"]), "without,", len(result[id_]["terminals"]), "terminal outlines")
    path = os.path.join(HERE, "..", "public", "data", "gates.json")
    json.dump(result, open(path, "w"), separators=(",", ":"))
    print(os.path.getsize(path), "bytes")
