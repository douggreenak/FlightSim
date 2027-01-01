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


# Where each band ends, as a share of the way from the front edge of the green to the front of the navy. In
# photographs of the aircraft the green is a narrow stripe (about a fifth), the bright light blue the widest, and the
# mid blue a little narrower than it; the traced edges had the green twice as wide and the light blue too narrow.
SPLIT = (0.0, 0.19, 0.65, 1.0)
LOWEST = 8.4  # No band starts further forward than this (aft, metres)


def band_edges(up):
    """Front edge of the green, light blue, mid blue and navy bands at each height `up`, in metres aft."""
    def edge(i):
        xs, aft = EDGES[i]
        # Below the lowest traced point the band carries on down in a straight line, so that it sweeps on towards the
        # keel and does not drop straight down (which left steps in the paint along the belly).
        slope = (aft[1] - aft[0]) / (xs[1] - xs[0])
        return np.maximum(np.where(up < xs[0], aft[0] + (up - xs[0]) * slope, np.interp(up, xs, aft)), LOWEST)
    front, back = edge(0), edge(3)
    return [front + (back - front) * f for f in SPLIT]


# The colours of the finished picture (measured in it), to touch it up without the artwork. The navy is the one the
# fin and the body had; in daylight photographs it is a little bluer and has no red in it (a sunlit fin is about 0, 36, 74).
FINISHED = (WHITE, (176, 208, 104), (108, 188, 230), (36, 108, 176), (5, 26, 66))
FINISHED_NAVY = ((13, 22, 61), FINISHED[4])


def touch_up_navy(image):
    """Moves the body and fin's deep navy to the bluer one in `FINISHED`, soft edges and all."""
    source = image.astype(np.float32)
    old, new = FINISHED_NAVY
    far = np.sqrt(((source - old) ** 2).sum(axis=2))
    shift = np.clip(1 - (far - 14) / 30, 0, 1)[..., None] * (np.array(new, np.float32) - old)
    return np.clip(source + shift, 0, 255).astype(np.uint8)


def repaint(image, objects, palette=(WHITE, GREEN, LIGHT, MID, NAVY)):
    """`image` is height x width x 3; `objects` are the mesh's, as read from the .ac file.

    `palette` says which colours the picture has: the artwork's own, or `FINISHED`.
    """
    white, green, light, mid, navy = palette
    h, w = image.shape[:2]
    source = image.astype(np.float32)
    far = lambda colour: np.sqrt(((source - colour) ** 2).sum(axis=2))
    # Only paint is changed: outlines, windows and lettering stay.
    # Blues and greens, with the soft edges between them, so no old outline is left behind.
    spread = source.max(axis=2) - source.min(axis=2)
    coloured = (np.minimum.reduce([far(c) for c in (green, light, mid)]) < 40) | (source[..., 2] - source[..., 0] > 30) | (spread > 34)
    paint = coloured | (far(white) < 12) | (far(navy) < 30)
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
                if at[:, 0].max() < 8.2:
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
                edges = band_edges(up)
                colour = np.empty(aft.shape + (3,), np.float32)
                colour[:] = white
                for edge, band in zip(edges, (green, light, mid, navy)):
                    over = np.clip((aft - edge) * 60 + 0.5, 0, 1)[..., None]
                    colour = colour * (1 - over) + np.array(band, np.float32) * over
                region = (slice(c, d), slice(a, b))
                ahead = aft < edges[0]
                behind = aft > edges[3] + 0.02
                # The bands run down the sides to the keel, where the belly's own picture takes over (it is the fourth strip
                # of the sheet, below the two sides and the roof).
                sides = y.mean() < 0.266 * h
                change = inside & (up > (-2.0 if sides else -1.2)) & (up < 4.6) & paint[region]
                # Ahead of the bands only stray colour is cleared; behind them, stray
                # bands on the body, but not the hood drawn round the face on the fin.
                # Some panels of the body are very long: nothing forward of the tail is touched.
                change &= aft > (8.3 if sides else 9.2)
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


# The winglet's stripes. Each of the two winglet pictures (box as x0, x1, y0, y1 in 4096 pixels) has the four bands fanned
# across the blade's foot. On the aircraft (N913AK and N806AK in photographs) the green is a fine line, the light blue takes
# close to half of the stripe, the mid blue most of the rest, and only the lowest edge is dark: the drawn green was more
# than a third and the navy a fifth.
WINGLET_BOXES = ((2650, 3250, 3500, 4080), (3300, 3900, 3500, 4080))
WINGLET_SPLIT = (0.0, 0.17, 0.62, 0.92, 1.0)


def winglet_bands(image, box=None, split=WINGLET_SPLIT, palette=FINISHED):
    """Divides each winglet's stripe between the bands again, along straight lines across it (`split`: where each starts)."""
    out = image.copy()
    colours = np.stack([np.array(c, np.float32) for c in palette[1:]])
    for x0, x1, y0, y1 in ([box] if box else WINGLET_BOXES):
        reg = image[y0:y1, x0:x1].astype(np.float32)
        h, w = reg.shape[:2]
        ys, xs = np.mgrid[0:h, 0:w]
        dist = np.sqrt(((reg[..., None, :] - colours) ** 2).sum(axis=3))
        band = dist.argmin(axis=2)
        # Coloured pixels, and the soft edge round them.
        stripe = (dist.min(axis=2) < 40) & (reg.max(axis=2) - reg.min(axis=2) > 30)
        if stripe.sum() < 1000:
            continue
        # The stripe's own direction is that of the green band; `across` points from the green to the navy.
        pts = np.stack([xs[stripe & (band == 0)], ys[stripe & (band == 0)]], 1).astype(np.float32)
        centre = pts.mean(axis=0)
        axis = np.linalg.svd(pts - centre, full_matrices=False)[2][0]
        across = np.array([-axis[1], axis[0]], np.float32)
        t = (xs - centre[0]) * across[0] + (ys - centre[1]) * across[1]
        if t[stripe & (band == 3)].mean() < t[stripe & (band == 0)].mean():
            t = -t
        top, bottom = np.percentile(t[stripe & (band == 0)], 2), np.percentile(t[stripe & (band == 3)], 98)
        share = (t - top) / (bottom - top)
        new = reg.copy()
        edge = stripe | (ndimage_grow(stripe) & (np.abs(reg - 255).max(axis=2) > 12) & (reg.max(axis=2) > 90))
        # Straight edges, soft by about a pixel.
        paint = np.broadcast_to(colours[0], reg.shape).copy()
        for i in range(1, 4):
            cut = np.clip((share - split[i]) * (bottom - top) / 1.6 + 0.5, 0, 1)[..., None]
            paint += cut * (colours[i] - colours[i - 1])
        new[edge & (share > -0.01)] = paint[edge & (share > -0.01)]
        out[y0:y1, x0:x1] = np.clip(new, 0, 255).astype(np.uint8)
    return out


def ndimage_grow(mask, steps=2):
    """The mask grown by `steps` pixels in every direction."""
    grown = mask.copy()
    for _ in range(steps):
        p = np.pad(grown, 1)
        grown = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
    return grown
