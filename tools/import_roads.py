#!/usr/bin/env python3
"""Turns Overpass downloads of roads into compact lines, to paint on the ground and light at night.

Usage: import_roads.py highways.json [service-fai.json service-anc.json]
Writes public/data/roads.json (motorway to residential), roads-more.json (unclassified roads and
tracks, fetched lazily), and with the city downloads roads-fai.json and roads-anc.json (service
roads and parking lots, fetched when the aircraft nears each city).

Queries (Overpass wants a User-Agent header; keep the downloads in .cache/osm/):
  highways.json: [out:json][timeout:600];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|track)$"]
                 (60.9,-150.6,65.1,-145.4);out tags geom;
  service-fai.json / service-anc.json: [out:json][timeout:300];(way["highway"="service"](BOX);way["amenity"="parking"](BOX););out tags geom;
                 with BOX (64.55,-148.3,64.95,-146.9) for Fairbanks and (61.05,-150.10,61.30,-149.70) for Anchorage.
Data (c) OpenStreetMap contributors, ODbL.

Road file: each road is its code (the rank, plus 16 where the surface is unpaved), then latitude and
longitude in hundred-thousandths of a degree. Parking lots: 1 if unpaved else 0, then the ring the same way.
"""
import json
import math
import sys

RANKS = ["motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "track", "service"]
# OSM surface values that are not hard paving.
UNPAVED = {"unpaved", "gravel", "fine_gravel", "compacted", "dirt", "dirt/sand", "ground", "earth", "mud", "sand", "pebblestone", "grass", "gravel;dirt", "rock", "woodchips"}
HARD = {"asphalt", "paved", "concrete", "concrete:plates", "concrete:lanes", "paving_stones", "sett", "bricks", "wood", "metal", "chipseal", "cobblestone"}
# Service ways that are drives, aisles and the like clutter the ground and add nothing from the air.
SKIP_SERVICE = {"driveway", "parking_aisle", "drive-through", "emergency_access", "slipway", "fire", "driveway,_parking", "weigh_station"}
# Parking of these kinds is not a lot of cars on the open ground.
SKIP_PARKING = {"multi-storey", "underground", "rooftop", "carports", "garage_boxes", "layby", "street_side", "lane"}


def simplify(points, tolerance=3.0):
    """Douglas-Peucker, with the tolerance in metres."""
    if len(points) < 3:
        return points
    k = 111320 * math.cos(math.radians(points[0][0]))
    xy = [(p[1] * k, p[0] * 111320) for p in points]
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        a, b = todo.pop()
        ax, ay = xy[a]
        dx, dy = xy[b][0] - ax, xy[b][1] - ay
        length = math.hypot(dx, dy)
        worst, at = 0.0, None
        for i in range(a + 1, b):
            px, py = xy[i][0] - ax, xy[i][1] - ay
            d = abs(px * dy - py * dx) / length if length else math.hypot(px, py)
            if d > worst:
                worst, at = d, i
        if at is not None and worst > tolerance:
            keep.add(at)
            todo += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def unpaved(tags):
    """Whether a way is gravel, dirt or the like: by its surface, or for a track by its grade where the surface is not given."""
    surface = tags.get("surface")
    if surface in UNPAVED:
        return True
    if surface in HARD:
        return False
    if tags["highway"] == "track":
        return tags.get("tracktype") != "grade1"
    return False


def encode(first, points):
    """The first number, then the points as steps (whole for the first pair) in 1e-5 degrees."""
    out, last = [first], (0, 0)
    for lat, lon in points:
        here = (round(lat * 1e5), round(lon * 1e5))
        out += [here[0] - last[0], here[1] - last[1]]
        last = here
    return out


def line(way, tolerance=3.0):
    return simplify([(p["lat"], p["lon"]) for p in way.get("geometry") or []], tolerance)


def write(name, data):
    path = "public/data/" + name
    json.dump(data, open(path, "w"), separators=(",", ":"))
    print(name, len(json.dumps(data, separators=(",", ":"))) // 1024, "KB")


def lot(way):
    """A parking lot as its unpaved flag and ring (without the repeated first point), or None."""
    tags = way.get("tags", {})
    ring = [(p["lat"], p["lon"]) for p in way.get("geometry") or []]
    if len(ring) < 4 or ring[0] != ring[-1] or tags.get("parking") in SKIP_PARKING:
        return None
    ring = simplify(ring[:-1] + ring[:1], 1.0)[:-1]
    # Smaller than a few cars, or not the middle of a lot at all.
    k = 111320 * math.cos(math.radians(ring[0][0]))
    area = abs(sum(a[1] * k * b[0] * 111320 - b[1] * k * a[0] * 111320 for a, b in zip(ring, ring[1:] + ring[:1]))) / 2
    if len(ring) < 3 or area < 60 or area > 80000:
        return None
    return encode(1 if unpaved(tags | {"highway": "parking"}) else 0, ring)


def elements(path):
    return json.load(open(path))["elements"]


main, more = [], []
for way in elements(sys.argv[1]):
    points = line(way)
    kind = way["tags"]["highway"]
    if len(points) < 2 or kind not in RANKS:
        continue
    (main if RANKS.index(kind) < 6 else more).append(encode(RANKS.index(kind) + (16 if unpaved(way["tags"]) else 0), points))
write("roads.json", main)
write("roads-more.json", more)
print(len(main), "roads,", len(more), "unclassified roads and tracks")

for city, path in zip(["fai", "anc"], sys.argv[2:]):
    service, lots = [], []
    for way in elements(path):
        tags = way.get("tags", {})
        if tags.get("highway") == "service":
            points = line(way)
            if tags.get("service") not in SKIP_SERVICE and len(points) >= 2:
                service.append(encode(8 + (16 if unpaved(tags) else 0), points))
        elif tags.get("amenity") == "parking":
            ring = lot(way)
            if ring:
                lots.append(ring)
    write(f"roads-{city}.json", {"roads": service, "lots": lots})
    print(city, len(service), "service roads,", len(lots), "parking lots")
