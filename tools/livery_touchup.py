#!/usr/bin/env python3
"""Touches up the finished Alaska paint of the 737 (public/models/tex/max-Models-Liveries-9-ASA.webp) from photographs.

    git clone https://github.com/REXO-77/737-MAX.git .cache/fg/max         (GPL-2.0; only the mesh is read)
    python3 tools/livery_touchup.py

Needs ffmpeg (through tools/img.py) and numpy, no ImageMagick. It can be run again and again on its own result: every
fix paints a region from the aircraft's own geometry and does not depend on what was there. convert_models.py runs it
after it has written the paint. The fixes, each checked against photographs of Alaska's 737 MAX in the current paint
(N913AK, Wikimedia Commons, used for reference only; no artwork is copied):

 * The sweeping bands under the tail (tools/tail_paint.py): the green is a narrow stripe, the light blue the widest band.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import ac3d  # noqa: E402
import img  # noqa: E402
import tail_paint  # noqa: E402

ROOT = os.path.dirname(HERE)
PAINT = os.path.join(ROOT, "public/models/tex/max-Models-Liveries-9-ASA.webp")
MESH = os.path.join(ROOT, ".cache/fg/max/Models/737-9.ac")


def touch_up(image, mesh):
    """`image` is the finished paint, height x width x 3."""
    image = tail_paint.winglet_bands(image)
    return tail_paint.touch_up_navy(tail_paint.repaint(image, mesh, tail_paint.FINISHED))


def selftest():
    """Checks, with no pictures or mesh, that the bands come in order and in the photographed proportions."""
    import numpy as np
    up = np.linspace(-1.9, 3.5, 60)
    edges = tail_paint.band_edges(up)
    assert all((edges[i + 1] >= edges[i] - 1e-9).all() for i in range(3)), "bands out of order"
    assert (np.diff(edges[0][up < -1.05]) >= -1e-9).all() and edges[0].min() >= tail_paint.LOWEST - 1e-9, "band runs forward of its limit"
    wide = edges[3] - edges[0]
    assert abs(((edges[1] - edges[0]) / np.maximum(wide, 1e-9))[wide > 0.1].mean() - 0.19) < 0.01, "green is a fifth of the stripe"
    assert (((edges[2] - edges[1]) / np.maximum(wide, 1e-9))[wide > 0.1] > 0.4).all(), "light blue is the widest band"
    # A striped wedge of the winglet's colours, drawn in equal parts, comes out in the photographed shares.
    palette = tail_paint.FINISHED[1:]
    h, w = 300, 150
    ys, xs = np.mgrid[0:h, 0:w]
    image = np.full((h, w, 3), 255, np.uint8)
    cut = np.clip(((ys + xs * 0.3 - 60) / 160 * 4).astype(int), 0, 3)
    stripe = (ys + xs * 0.3 >= 60) & (ys + xs * 0.3 < 220)
    for i, c in enumerate(palette):
        image[stripe & (cut == i)] = c
    done = tail_paint.winglet_bands(image, box=(0, w, 0, h))
    share = [((done == c).all(axis=2).sum()) / stripe.sum() for c in palette]
    for got, want in zip(share, np.diff(tail_paint.WINGLET_SPLIT)):
        assert abs(got - want) < 0.06, f"winglet bands {share}"
    assert (done[~stripe] == 255).all(), "white was painted over"
    print("ok")


def main():
    if "--selftest" in sys.argv:
        return selftest()
    if not os.path.exists(MESH):
        sys.exit(f"{MESH} is missing: see the top of this file")
    image = img.read(PAINT, channels=3)
    mesh = []
    ac3d.read_ac(MESH, ac3d.IDENTITY, (0, 0, 0), mesh)
    img.write(touch_up(image, mesh), PAINT, quality=86)
    print("touched up", os.path.relpath(PAINT, ROOT))


if __name__ == "__main__":
    main()
