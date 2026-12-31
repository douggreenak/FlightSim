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
