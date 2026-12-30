"""Repaints the sweeping bands at the root of the 737's fin.

The Alaska artwork is in several pieces (sides, roof, fin, doors) whose bands do
not meet, leaving a step where the fin joins the body. Here each texel of the
rear fuselage takes its colour from where it sits on the aircraft, seen from the
side, so that the bands sweep unbroken from the belly up into the fin.
Needs numpy.
"""
import numpy as np

WHITE, GREEN, LIGHT, MID, NAVY = (255, 255, 255), (177, 215, 138), (70, 168, 198), (15, 123, 182), (0, 65, 106)

# The front edge of each band, and the back of the last, as (aft, up) in metres.
def _edge(points):
    """Points were traced on a side view at 110 pixels a metre from aft 9, up 10."""
    xy = sorted((10 - y / 110, 9 + x / 110) for x, y in points)
    return np.array([p[0] for p in xy]), np.array([p[1] for p in xy])

EDGES = [_edge(p) for p in (
    [(20, 1215), (150, 1150), (300, 1085), (420, 1012), (500, 945), (575, 872), (625, 808), (690, 728), (750, 660)],
    [(190, 1215), (330, 1122), (450, 1040), (540, 962), (606, 880), (650, 800), (692, 728), (752, 660)],
    [(262, 1215), (390, 1125), (500, 1045), (590, 965), (660, 878), (700, 805), (730, 748), (760, 692), (800, 640)],
    [(345, 1215), (480, 1140), (580, 1062), (650, 980), (705, 878), (732, 805), (755, 740), (782, 680), (815, 635)],
)]


# The last two windows of each row are only outlined: their place, as (aft, up)
# in metres, and the two tones the rest are painted.
BLANK_WINDOWS = ((12.875, 13.175), (13.40, 13.70))
WINDOW_UP, BLIND, ROUND = (0.685, 1.06), 0.86, 0.07
UPPER, LOWER = (70, 80, 94), (38, 45, 56)


# The artwork's colours, and what they are in sunlit photographs of the aircraft:
# the blues are deeper, and the belly is a light grey.
MATCHED = [(NAVY, (8, 44, 84)), ((1, 64, 107), (8, 44, 84)), (MID, (38, 112, 178)), (LIGHT, (110, 190, 232)),
           (GREEN, (178, 210, 105)), ((160, 170, 180), (196, 201, 207))]


def recolour(image):
    """Shifts each of the artwork's colours to its match, soft edges and all."""
    source = image.astype(np.float32)
    out = source.copy()
    for old, new in MATCHED:
        far = np.sqrt(((source - old) ** 2).sum(axis=2))
        out += np.clip(1 - (far - 12) / 30, 0, 1)[..., None] * (np.array(new, np.float32) - old)
    return np.clip(out, 0, 255).astype(np.uint8)


def repaint(image, objects):
    """`image` is height x width x 3; `objects` are the mesh's, as read from the .ac file."""
    h, w = image.shape[:2]
    source = image.astype(np.float32)
    far = lambda colour: np.sqrt(((source - colour) ** 2).sum(axis=2))
    # Only paint is changed: outlines, windows and lettering stay.
    # Blues and greens, with the soft edges between them, so no old outline is left behind.
    coloured = (np.minimum.reduce([far(c) for c in (GREEN, LIGHT, MID)]) < 40) | (source[..., 2] - source[..., 0] > 30)
    paint = coloured | (far(WHITE) < 12) | (far(NAVY) < 30)
    out = image.copy()
    for o in objects:
        # Only these: small parts borrow scraps of artwork from all over the sheet.
        if o["name"] not in ("fuselage", "v-stab", "door.ALO", "door.ARO"):
            continue
        verts = np.array(o["verts"])
        if verts[:, 0].max() < 9:
            continue
        for _, _, refs in o["surfaces"]:
            for t in range(1, len(refs) - 1):
                tri = (refs[0], refs[t], refs[t + 1])
                at = np.array([verts[r[0]] for r in tri])
                uv = np.array([(r[1] * o["rep"][0] + o["off"][0], r[2] * o["rep"][1] + o["off"][1]) for r in tri])
                if at[:, 0].max() < 9:
                    continue
                x, y = uv[:, 0] * w, (1 - uv[:, 1]) * h
                a, b = max(0, int(x.min()) - 2), min(w, int(x.max()) + 3)
                c, d = max(0, int(y.min()) - 2), min(h, int(y.max()) + 3)
                den = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2])
                if a >= b or c >= d or abs(den) < 1e-9:
                    continue
                gx, gy = np.meshgrid(np.arange(a, b) + 0.5, np.arange(c, d) + 0.5)
                l0 = ((y[1] - y[2]) * (gx - x[2]) + (x[2] - x[1]) * (gy - y[2])) / den
                l1 = ((y[2] - y[0]) * (gx - x[2]) + (x[0] - x[2]) * (gy - y[2])) / den
                l2 = 1 - l0 - l1
                # A texel and a half beyond each edge too, or seams show. Slivers are
                # skipped: their margins reach into other people's artwork.
                slack = [1.5 * np.hypot(x[j] - x[k], y[j] - y[k]) / abs(den) for j, k in ((1, 2), (2, 0), (0, 1))]
                if max(slack) > 0.5:
                    continue
                inside = (l0 >= -slack[0]) & (l1 >= -slack[1]) & (l2 >= -slack[2])
                aft = l0 * at[0, 0] + l1 * at[1, 0] + l2 * at[2, 0]
                up = l0 * at[0, 1] + l1 * at[1, 1] + l2 * at[2, 1]
                edges = [np.interp(up, *e) for e in EDGES]
                colour = np.empty(aft.shape + (3,), np.float32)
                colour[:] = WHITE
                for edge, band in zip(edges, (GREEN, LIGHT, MID, NAVY)):
                    over = np.clip((aft - edge) * 60 + 0.5, 0, 1)[..., None]
                    colour = colour * (1 - over) + np.array(band, np.float32) * over
                region = (slice(c, d), slice(a, b))
                ahead = aft < edges[0]
                behind = aft > edges[3] + 0.02
                change = inside & (up > -1.2) & (up < 4.6) & paint[region]
                # Ahead of the bands only stray colour is cleared; behind them, stray
                # bands on the body, but not the hood drawn round the face on the fin.
                # Some panels of the body are very long: nothing forward of the tail is touched.
                change &= aft > 9.2
                change &= ~ahead | (coloured[region] & (up > 0))
                # The registration and flag are left as they are.
                change &= ~((aft < 12.4) & (up > 1.05) & (up < 1.9))
                change &= ~behind | (coloured[region] & (up < 2.23))
                out[region][change] = colour[change].astype(np.uint8)
                if o["name"] != "fuselage":
                    continue
                for first, last in BLANK_WINDOWS:
                    # A rectangle with rounded corners.
                    dx = np.maximum(np.abs(aft - (first + last) / 2) - ((last - first) / 2 - ROUND), 0)
                    dy = np.maximum(np.abs(up - sum(WINDOW_UP) / 2) - ((WINDOW_UP[1] - WINDOW_UP[0]) / 2 - ROUND), 0)
                    pane = inside & (np.hypot(dx, dy) <= ROUND)
                    out[region][pane] = np.where(up[pane][:, None] > BLIND, UPPER, LOWER)
    return out
