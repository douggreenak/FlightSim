"""What shines on the 737 after dark, as a picture wrapped like its paint: the
cabin windows from inside, and the fin in the light of the logo lamps.
Needs numpy.
"""
import numpy as np

# The two rows of cabin windows in the artwork, as fractions of its height.
ROWS = ((415 / 8192, 545 / 8192), (1645 / 8192, 1775 / 8192))
GLASS = ((38, 45, 56), (70, 80, 94))  # The two tones the windows are painted.
LAMPLIGHT = (255, 216, 160)
LOGO_LOW, LOGO_HIGH = 1.1, 0.55  # How brightly the fin is lit at its root and tip.


def windows(image):
    """Each cabin window in turn, as (where it is, which of those texels are glass)."""
    h = image.shape[0]
    for top, bottom in ROWS:
        rows = slice(int(top * h), int(bottom * h))
        glass = np.minimum.reduce([np.abs(image[rows].astype(int) - tone).max(axis=2) for tone in GLASS]) < 9
        columns = np.flatnonzero(glass.any(axis=0))
        for window in np.split(columns, np.flatnonzero(np.diff(columns) > 1) + 1):
            if len(window) >= 4:
                span = slice(window[0], window[-1] + 1)
                yield (rows, span), glass[:, span]


def shades(image):
    """By day some blinds are part or fully down, showing pale in the window."""
    out = image.copy()
    chance = np.random.default_rng(8)
    for where, glass in windows(image):
        if chance.random() > 0.3:
            continue
        lines = np.flatnonzero(glass.any(axis=1))
        if not len(lines):
            continue
        down = lines[0] + int(np.ceil(len(lines) * chance.choice((0.45, 0.65, 1.0))))
        blind = glass.copy()
        blind[down:] = False
        out[where][blind] = (168, 164, 154)
    return out


def glow(image, objects):
    """`image` is the finished paint, height x width x 3; `objects` are the mesh's."""
    h, w = image.shape[:2]
    out = np.zeros((h, w, 3), np.float32)
    chance = np.random.default_rng(737)
    # Some shades are down, and not all windows are lit alike.
    for where, glass in windows(image):
        level = 0.12 if chance.random() < 0.15 else chance.uniform(0.7, 1.0)
        out[where][glass] = np.array(LAMPLIGHT, np.float32) * level
    for o in objects:
        if o["name"] not in ("v-stab", "rudder"):
            continue
        verts = np.array(o["verts"])
        root, tip = verts[:, 1].min(), verts[:, 1].max()
        for _, _, refs in o["surfaces"]:
            for t in range(1, len(refs) - 1):
                tri = (refs[0], refs[t], refs[t + 1])
                up = np.array([verts[r[0]][1] for r in tri])
                x = np.array([(r[1] * o["rep"][0] + o["off"][0]) * w for r in tri])
                y = np.array([(1 - r[2] * o["rep"][1] - o["off"][1]) * h for r in tri])
                den = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2])
                a, b = max(0, int(x.min()) - 1), min(w, int(x.max()) + 2)
                c, d = max(0, int(y.min()) - 1), min(h, int(y.max()) + 2)
                if a >= b or c >= d or abs(den) < 1:
                    continue
                gx, gy = np.meshgrid(np.arange(a, b) + 0.5, np.arange(c, d) + 0.5)
                l0 = ((y[1] - y[2]) * (gx - x[2]) + (x[2] - x[1]) * (gy - y[2])) / den
                l1 = ((y[2] - y[0]) * (gx - x[2]) + (x[0] - x[2]) * (gy - y[2])) / den
                l2 = 1 - l0 - l1
                # A texel beyond each edge, so that no dark seams show.
                slack = [1.5 * np.hypot(x[j] - x[k], y[j] - y[k]) / abs(den) for j, k in ((1, 2), (2, 0), (0, 1))]
                inside = (l0 >= -slack[0]) & (l1 >= -slack[1]) & (l2 >= -slack[2])
                height = np.clip((l0 * up[0] + l1 * up[1] + l2 * up[2] - root) / (tip - root), 0, 1)
                lit = np.minimum(image[c:d, a:b] * (LOGO_LOW + (LOGO_HIGH - LOGO_LOW) * height)[..., None], 215)
                out[c:d, a:b][inside] = lit[inside]
    return out.astype(np.uint8)
