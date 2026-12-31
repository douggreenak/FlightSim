#!/usr/bin/env python3
"""Picks Fairbanks International's buildings, with their real outlines, out of the
OpenStreetMap download that import_buildings.py uses. Data (c) OpenStreetMap contributors, ODbL.

  python3 tools/import_fai.py buildings.json [more.json...]
"""
import json
import math
import sys

from import_buildings_lib import box, elements

CENTRE = (64.8175, -147.8698)
M = 111320
K = M * math.cos(math.radians(CENTRE[0]))


def xy(lat, lon):
    return (lon - CENTRE[1]) * K, (lat - CENTRE[0]) * M


def aerial(px, py):
    """A pixel of the joined zoom 16 aerial picture of the terminal (USGS, from tile 5848/17132)."""
    lon = (5848 + px / 256) / 65536 * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (17132 + py / 256) / 65536))))
    return [round(lat, 6), round(lon, 6)]


def roof(points):
    """Traced on the terminal enlarged five times, from (270, 260)."""
    return [aerial(270 + x / 5, 260 + y / 5) for x, y in points]


def paving(points):
    """Traced on the same two and a half times picture."""
    return [aerial(90 + x / 2.5, 110 + y / 2.5) for x, y in points]


def car_rows(rows):
    """Traced on the car parks enlarged two and a half times, from (90, 110)."""
    return [[aerial(90 + a / 2.5, 110 + b / 2.5), aerial(90 + c / 2.5, 110 + d / 2.5)] for a, b, c, d in rows]


# What the aerial picture shows of the terminal, which OpenStreetMap's single outline does not.
TERMINAL = {
    "ring": roof([(88, 570), (500, 340), (845, 118), (895, 225), (875, 235), (890, 270), (815, 312), (848, 322),
                  (905, 440), (880, 465), (700, 605), (600, 690), (460, 840), (330, 745), (300, 728), (150, 790),
                  (120, 700), (142, 692)]),
    # The tall entrance hall along the road side.
    "hall": roof([(88, 570), (500, 340), (845, 118), (880, 185), (560, 385), (150, 605)]),
    # Raised parts of the roof, which throw the shadows.
    "blocks": [roof(p) for p in (
        [(552, 400), (625, 362), (682, 430), (612, 470)], [(352, 622), (405, 600), (470, 668), (418, 700)],
        [(432, 702), (505, 630), (590, 690), (522, 772)], [(668, 418), (835, 305), (850, 325), (700, 430)],
        [(540, 560), (640, 505), (700, 585), (590, 655)])],
    # The six jet bridges, from the wall to the aircraft door.
    "bridges": [roof(p) for p in (
        [(325, 760), (320, 808), (202, 952)], [(462, 838), (392, 915), (366, 1080)],
        [(528, 792), (542, 872), (568, 975)], [(688, 630), (724, 755)], [(788, 532), (893, 658)],
        [(878, 495), (1012, 505)])],
    "lots": [paving(p) for p in (
        [(400, 425), (690, 215), (722, 150), (800, 90), (905, 40), (990, 12), (1045, 70), (1050, 250), (830, 400), (690, 505), (520, 592), (470, 500)],
        [(140, 500), (290, 462), (385, 450), (475, 560), (490, 612), (420, 652), (330, 682), (240, 662), (190, 622), (150, 560)],
        [(100, 742), (140, 725), (242, 760), (120, 905), (48, 900)])],
    # The pale concrete round the gates.
    "pads": [paving([(440, 800), (545, 735), (600, 745), (715, 755), (800, 690), (890, 610), (1000, 620), (1000, 720), (760, 990), (520, 995), (440, 900)])],
    # The jet bridges with an airliner at their end.
    "occupied": [1, 3],
    "rows": car_rows([
        (425, 420, 690, 228), (462, 476, 768, 262), (497, 527, 800, 300), (518, 580, 842, 345), (722, 472, 930, 322),
        (228, 532, 400, 490), (228, 582, 420, 525), (250, 615, 448, 555), (205, 620, 300, 662), (322, 660, 482, 605),
        (110, 795, 148, 732), (125, 855, 215, 765)]),
}


aprons = [xy(*p) for _, path in json.load(open("public/data/aeroway.json"))["aprons"] for p in path]
out = []
for way in elements(sys.argv[1:]):
    tags, geom = way.get("tags", {}), way.get("geometry") or []
    if "building" not in tags or len(geom) < 4:
        continue
    points = [xy(p["lat"], p["lon"]) for p in geom[:-1]]
    cx, cy = (sum(v) / len(points) for v in zip(*points))
    if math.hypot(cx, cy) > 2200:
        continue
    types = (tags.get("aeroway"), tags.get("building"))
    # The charter operators' own "terminals" are sheds with a big door.
    kind = "terminal" if "terminal" in types and "International" in tags.get("name", "") else \
        "hangar" if "hangar" in types or "terminal" in types else "shed"
    if kind == "shed" and min(math.hypot(cx - x, cy - y) for x, y in aprons) > 110:
        continue
    area, x, y, w, d, a = box(points)
    if area < 60:
        continue
    item = {"kind": kind, "ring": [[round(p["lat"], 6), round(p["lon"], 6)] for p in geom[:-1]],
            # Middle, width, depth and the width axis's angle anticlockwise from east.
            "box": [round(CENTRE[0] + y / M, 6), round(CENTRE[1] + x / K, 6), round(w, 1), round(d, 1), round(math.degrees(a), 1)]}
    if tags.get("name"):
        item["name"] = tags["name"]
    if kind == "terminal":
        item.update(TERMINAL)
    out.append(item)
json.dump(out, open("public/data/fai.json", "w"), separators=(",", ":"))
print(len(out), "buildings", {k: sum(o["kind"] == k for o in out) for k in ("terminal", "hangar", "shed")})
