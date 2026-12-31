"""Shared by the building importers."""
import json
import math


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


M_PER_DEG = 111320
ROW = 0.0005  # Degrees of latitude per bucket of water-outline edges.


class Water:
    """Answers whether a place is in a river or lake of public/data/water.json (rings of lat, lon, lat, lon...)."""

    def __init__(self, bodies):
        self.rows = {}
        self.boxes = []
        for n, rings in enumerate(bodies):
            lats = [r[i] for r in rings for i in range(0, len(r), 2)]
            lons = [r[i] for r in rings for i in range(1, len(r), 2)]
            self.boxes.append((min(lats), max(lats), min(lons), max(lons)))
            for r in rings:
                pts = [(r[i], r[i + 1]) for i in range(0, len(r), 2)]
                for (la1, lo1), (la2, lo2) in zip(pts, pts[1:] + pts[:1]):
                    if la1 == la2:
                        continue
                    for row in range(math.floor(min(la1, la2) / ROW), math.floor(max(la1, la2) / ROW) + 1):
                        self.rows.setdefault(row, []).append((n, la1, lo1, la2, lo2))

    def contains(self, lat, lon):
        odd = {}
        for n, la1, lo1, la2, lo2 in self.rows.get(math.floor(lat / ROW), ()):
            if (la1 > lat) != (la2 > lat) and lon < (lo2 - lo1) * (lat - la1) / (la2 - la1) + lo1:
                odd[n] = not odd.get(n, False)
        return any(odd.values())

    def near(self, lat, lon, reach):
        return any(s - reach < lat < n + reach and w - reach < lon < e + reach for s, n, w, e in self.boxes)


def clip_to_land(water, lat, lon, width, depth, angle, step=2.0, share=0.05):
    """A building box without the strips along its sides that stand in water.

    Returns (lat, lon, width, depth), or None if the box is mostly water.
    Sides are trimmed while more than `share` of the strip along them is wet; a box that is
    still more than a twentieth wet after that is dropped.
    """
    reach = math.hypot(width, depth) / 2 / M_PER_DEG * 1.5
    if not water.near(lat, lon, reach):
        return (lat, lon, width, depth)
    a = math.radians(angle)
    c, s = math.cos(a), math.sin(a)
    k = M_PER_DEG * math.cos(math.radians(lat))

    def wet(u, v):
        east, north = u * c - v * s, u * s + v * c
        return water.contains(lat + north / M_PER_DEG, lon + east / k)

    nu, nv = max(2, round(width / step)), max(2, round(depth / step))
    grid = [[wet(-width / 2 + (i + 0.5) * width / nu, -depth / 2 + (j + 0.5) * depth / nv) for j in range(nv)] for i in range(nu)]
    if not any(any(col) for col in grid):
        return (lat, lon, width, depth)
    lo_u, hi_u, lo_v, hi_v = 0, nu, 0, nv
    while True:
        if hi_u - lo_u < 2 or hi_v - lo_v < 2:
            return None
        sides = {
            'w': sum(grid[lo_u][j] for j in range(lo_v, hi_v)) / (hi_v - lo_v),
            'e': sum(grid[hi_u - 1][j] for j in range(lo_v, hi_v)) / (hi_v - lo_v),
            's': sum(grid[i][lo_v] for i in range(lo_u, hi_u)) / (hi_u - lo_u),
            'n': sum(grid[i][hi_v - 1] for i in range(lo_u, hi_u)) / (hi_u - lo_u),
        }
        worst = max(sides, key=sides.get)
        if sides[worst] <= share:
            break
        if worst == 'w': lo_u += 1
        elif worst == 'e': hi_u -= 1
        elif worst == 's': lo_v += 1
        else: hi_v -= 1
    cells = (hi_u - lo_u) * (hi_v - lo_v)
    if sum(grid[i][j] for i in range(lo_u, hi_u) for j in range(lo_v, hi_v)) > 0.05 * cells:
        return None
    w2, d2 = (hi_u - lo_u) * width / nu, (hi_v - lo_v) * depth / nv
    cu = (lo_u + hi_u) / 2 * width / nu - width / 2
    cv = (lo_v + hi_v) / 2 * depth / nv - depth / 2
    return (lat + (cu * s + cv * c) / M_PER_DEG, lon + (cu * c - cv * s) / k, w2, d2)
