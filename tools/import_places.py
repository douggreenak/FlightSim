#!/usr/bin/env python3
"""Turns an Overpass download of place names into the small list the map writes over its ground.

Usage: import_places.py places.json    (keep the download in .cache/osm/; it is fetched once)
Writes public/data/places.json: [[name, latitude, longitude, rank], ...], the position in ten-thousandths
of a degree, rank 0 for a city, 1 a town, 2 a village, 3 a hamlet. Places with more people come first.

Query (Overpass wants a User-Agent header):
  [out:json][timeout:120];node["place"~"^(city|town|village|hamlet)$"]["name"](60.5,-152.5,66.0,-142.5);out tags center;
Data (c) OpenStreetMap contributors, ODbL.
"""
import json
import re
import sys
from pathlib import Path

RANK = {"city": 0, "town": 1, "village": 2, "hamlet": 3}


def people(tags):
    try:
        return int(re.sub(r"[^0-9]", "", tags.get("population", "")) or 0)
    except ValueError:
        return 0


def main(path):
    elements = json.loads(Path(path).read_text())["elements"]
    seen = set()
    places = []
    for e in elements:
        tags = e.get("tags", {})
        name, kind = tags.get("name"), tags.get("place")
        if not name or kind not in RANK or "lat" not in e or (name, kind) in seen:
            continue
        seen.add((name, kind))
        places.append((RANK[kind], -people(tags), name, round(e["lat"] * 1e4), round(e["lon"] * 1e4)))
    places.sort()
    out = [[name, lat, lon, rank] for rank, _, name, lat, lon in places]
    target = Path(__file__).resolve().parent.parent / "public" / "data" / "places.json"
    target.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"{len(out)} places, {target.stat().st_size} bytes -> {target}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
