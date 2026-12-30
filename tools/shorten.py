"""Makes the 737 MAX 9 shape the modeller drew into the MAX 8 flown here.

The MAX 8 is 2.64 m shorter: a length of body ahead of the wing and another
behind it (with the MAX 9's extra door) are taken out. The wing, engines and
main wheels stay where they are; the nose and tail close up to them.
"""

# Metres aft of the model's origin: the two slices removed.
FRONT = (-4.9, -3.38)
REAR = (6.75, 7.87)
# Skin to close the corner the fairing no longer covers: a strip of whole body from
# ahead of the wing, moved aft, in a plain white spot of the artwork.
PATCH_FROM, PATCH_TO, PATCH_LENGTH = -6.3, FRONT[1], 0.95
PATCH_UP = (-0.6, 0.2)
WHITE = (0.052, 0.554)
NOSE_MOVES, TAIL_MOVES = FRONT[1] - FRONT[0], REAR[0] - REAR[1]

# The only parts long enough to run through a slice.
CUT = ("fuselage", "antennae")


def shorten(objects):
    for o in objects:
        aft = [v[0] for v in o["verts"]]
        if o["name"] in CUT:
            _cut(o)
        elif o["name"] == "belly":
            # The fairing under the wing root starts further aft, or it hides the end of the lettering.
            o["verts"] = [(-2 + (v[0] + 2) * 0.62, v[1], v[2]) if v[0] < -2 else v for v in o["verts"]]
        # Wings, engines and main wheels are out to the sides and stay put.
        elif max(abs(v[2]) for v in o["verts"]) < 2 or min(aft) > 12:
            move = NOSE_MOVES if max(aft) <= FRONT[0] else TAIL_MOVES if min(aft) >= REAR[1] else 0
            if move:
                o["verts"] = [(v[0] + move, v[1], v[2]) for v in o["verts"]]
                # Its hinges go with it. (Their points are right, up, aft.)
                o["anim"] = [{**s, "p": [s["p"][0], s["p"][1], round(s["p"][2] + move, 4)]} if "p" in s else s
                             for s in o.get("anim", [])]


def _cut(o):
    """Splits each polygon at the slices and closes the three lengths together."""
    verts, found = [], {}

    def vertex(p):
        key = tuple(round(x, 4) for x in p)
        if key not in found:
            found[key] = len(verts)
            verts.append(p)
        return found[key]

    def clip(polygon, limit, keep_ahead, axis=0):
        out = []
        for (p, u, v), (q, s, t) in zip(polygon, polygon[1:] + polygon[:1]):
            inside, next_inside = ((x[axis] <= limit) == keep_ahead or x[axis] == limit for x in (p, q))
            if inside:
                out.append((p, u, v))
            if inside != next_inside and p[axis] != limit and q[axis] != limit:
                f = (limit - p[axis]) / (q[axis] - p[axis])
                at = tuple(limit if i == axis else p[i] + f * (q[i] - p[i]) for i in range(3))
                out.append((at, u + f * (s - u), v + f * (t - v)))
        return out

    surfaces = []
    for flags, material, refs in o["surfaces"]:
        polygon = [(o["verts"][i], u, v) for i, u, v in refs]
        for piece, move in ((clip(polygon, FRONT[0], True), NOSE_MOVES),
                            (clip(clip(polygon, FRONT[1], False), REAR[0], True), 0),
                            (clip(polygon, REAR[1], False), TAIL_MOVES)):
            if len(piece) >= 3 and max(p[0] for p, _, _ in piece) - min(p[0] for p, _, _ in piece) + \
                    max(p[1] for p, _, _ in piece) - min(p[1] for p, _, _ in piece) > 1e-6:
                surfaces.append((flags, material, [(vertex((p[0] + move, p[1], p[2])), u, v) for p, u, v in piece]))
        if o["name"] == "fuselage":
            patch = clip(clip(polygon, PATCH_FROM, False), PATCH_FROM + PATCH_LENGTH, True)
            patch = clip(clip(patch, PATCH_UP[0], False, 1), PATCH_UP[1], True, 1)
            if len(patch) >= 3:
                move = PATCH_TO - PATCH_FROM
                surfaces.append((flags, material, [(vertex((p[0] + move, p[1], p[2] * 0.997)), *WHITE) for p, _, _ in patch]))
    o["verts"], o["surfaces"] = verts, surfaces
