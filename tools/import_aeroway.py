#!/usr/bin/env python3
"""Turns an Overpass download of airport pavement into a compact file.

Query: [out:json];(way["aeroway"~"^(taxiway|apron|taxilane)$"](59,-153,68,-141);
node["aeroway"="windsock"](59,-153,68,-141););out tags geom;
and, for multi-part aprons, relation["aeroway"~...](59,-153,68,-141);out geom;
A taxiway that OpenStreetMap names (ref=A) carries its letter as a third item, for the signs.
tools/import_taxiway_names.py adds the letters to an existing file without a new big download.
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import sys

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


LOOSE = {"unpaved", "gravel", "dirt", "grass", "ground", "earth", "sand"}

out = {"taxiways": [], "aprons": [], "windsocks": []}
for e in elements(sys.argv[1:]):
    tags = e.get("tags", {})
    kind = tags.get("aeroway")
    if e["type"] == "node":
        if kind == "windsock":
            out["windsocks"].append([round(e["lat"], 5), round(e["lon"], 5)])
        continue
    if kind not in ("taxiway", "apron", "taxilane"):
        continue
    points = [[round(p["lat"], 5), round(p["lon"], 5)] for p in e.get("geometry") or []]
    loose = int(tags.get("surface") in LOOSE)
    if kind == "apron" and len(points) >= 4:
        out["aprons"].append([loose, points])
    elif len(points) >= 2:
        ref = tags.get("ref", "").strip().upper()
        out["taxiways"].append([loose, points, ref] if kind == "taxiway" and 0 < len(ref) <= 3 else [loose, points])
json.dump(out, open("public/data/aeroway.json", "w"), separators=(",", ":"))
print({k: len(v) for k, v in out.items()})
