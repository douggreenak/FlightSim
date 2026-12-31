#!/usr/bin/env python3
"""Fits the curve that takes the Sentinel-2 pictures (far ground) to the look of the USGS ones (near ground).

The two meet in the tile tree, and the Sentinel mosaic is hazier (a floor of blue in the darks) and darker, so the
join shows as a rectangle. This downloads pairs of tiles of the same ground at zoom 12 from both servers (each file
once, cached in .cache/match/), matches the histogram of the brightness (the pooled quantiles of USGS against those of
Sentinel) and prints the curve as the knots `CURVE_KNOTS` in src/terrain/match.ts expects: the output for an input of
(i / 8) squared, i = 0..8, and the colour left over, `DEFAULT_TINT`.

Usage: tools/imagery_match.py          (prints the TypeScript; paste it into match.ts)
Sources: USGS National Map imagery (public domain), Sentinel-2 cloudless 2016 by EOX (CC BY 4.0, contains modified
Copernicus Sentinel data 2016). Only the fitted numbers are kept in the repository, never the pictures.
"""
import math
import os
import subprocess
import sys

import numpy as np

CACHE = os.path.join(os.path.dirname(__file__), "..", ".cache", "match")
USGS = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}"
SENTINEL = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg"
# Places in interior and southern Alaska where USGS has pictures at zoom 12 (lat, lon).
SITES = [(64.84, -147.7), (61.2, -149.9), (63.7, -148.9), (60.5, -151.2), (64.55, -149.1), (62.3, -150.1),
         (65.9, -147.0), (61.8, -148.9), (63.0, -151.0), (62.1, -145.5)]
KNOTS = 8


def tile(lat, lon, z):
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def fetch(kind, url, z, x, y):
    path = os.path.join(CACHE, f"{kind}-{z}-{x}-{y}.jpg")
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        subprocess.run(["curl", "-s", "-f", "-o", path, url.format(z=z, x=x, y=y)])
        if os.path.exists(path) and os.path.getsize(path) < 200:
            os.remove(path)
    return path if os.path.exists(path) else None


def load(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.uint8)
    n = int((len(a) / 3) ** 0.5)
    return a.reshape(-1, 3).astype(float) / 255


def main():
    usgs, sent, keys = [], [], []
    for lat, lon in SITES:
        x, y = tile(lat, lon, 12)
        for dx in (0, 1):
            for dy in (0, 1):
                u = fetch("u", USGS, 12, x + dx, y + dy)
                s = u and fetch("s", SENTINEL, 12, x + dx, y + dy)
                if u and s:
                    usgs.append(load(u))
                    sent.append(load(s))
                    keys.append((x + dx, y + dy))
    if not usgs:
        sys.exit("no tile pairs")
    U, S = np.concatenate(usgs), np.concatenate(sent)
    print(f"// {len(usgs)} tile pairs, {len(U)} pixels", file=sys.stderr)
    qs = np.linspace(0.2, 99.8, 400)
    xs = np.array([(i / KNOTS) ** 2 for i in range(KNOTS + 1)])
    # Matching each channel on its own turned the far ground rust red (it matches the histograms, not the colours),
    # so only the brightness is matched, and the colour of the ground is left as the picture has it.
    w = np.array([0.299, 0.587, 0.114])
    ls, lu = S @ w, U @ w
    qs_s, qs_u = np.percentile(ls, qs), np.percentile(lu, qs)
    qs_s = np.maximum.accumulate(qs_s + np.arange(len(qs_s)) * 1e-7)
    out = np.interp(xs, qs_s, qs_u)
    lo = xs < qs_s[0]
    out[lo] = xs[lo] * qs_u[0] / qs_s[0]
    hi = xs > qs_s[-1]
    out[hi] = qs_u[-1] + (xs[hi] - qs_s[-1]) * (1 - qs_u[-1]) / (1 - qs_s[-1])
    # Snow and cloud are rare in the pairs, so the top of the curve is only half trusted: pull it toward no change.
    top = xs > 0.6
    out[top] = 0.4 * out[top] + 0.6 * xs[top]
    # The darkest tail is water and shadow, which differ between the pairs for other reasons: keep the ratio of the first sound knot.
    low = xs < 0.1
    out[low] = xs[low] * out[3] / xs[3]
    out[0], out[-1] = 0.0, 1.0
    out = np.maximum.accumulate(np.clip(out, 0, 1))
    print("export const CURVE_KNOTS: number[] = [" + ", ".join(f"{v:.3f}" for v in out) + "];")
    # What is left per channel on land once the brightness is matched: the sensors' own colour difference.
    mapped = np.interp(np.sqrt(ls), np.sqrt(xs), out) / np.maximum(ls, 1e-3)
    ok = (ls > 0.04) & (ls < 0.4) & (lu < 0.5)
    tint = U[ok].mean(0) / (S[ok] * mapped[ok, None]).mean(0)
    print("export const DEFAULT_TINT: Gain = [" + ", ".join(f"{v:.3f}" for v in tint) + "];")
    # The same, for each land cover class: the colour the matched Sentinel still lacks (or has too much of) where
    # USGS shows that class. Tundra and bare ground differ most (the USGS pictures there are pale and grey-blue).
    cls = np.concatenate([classes(x, y) for x, y in keys])
    rows = []
    for g in range(14):
        m = ok & (cls == g)
        if m.sum() < 3000 or g in (1, 11, 12):
            rows.append([1.0, 1.0, 1.0])
            continue
        r = U[m].mean(0) / (S[m] * mapped[m, None]).mean(0) / tint
        rows.append(np.clip(1 + (r - 1) * 0.6, 0.75, 1.35))
        print(f"// class {g}: {m.sum()} pixels, ratio {np.round(r, 2)}", file=sys.stderr)
    print("export const CLASS_TINT: Gain[] = [")
    for r in rows:
        print("  [" + ", ".join(f"{v:.3f}" for v in r) + "],")
    print("];")


VEG = os.path.join(os.path.dirname(__file__), "..", "public", "data", "veg")
_blocks = {}


def block(lat, lon):
    key = (lat, lon)
    if key not in _blocks:
        path = os.path.join(VEG, "v1", f"n{lat}w{-lon}.png")
        if os.path.exists(path):
            raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                                 capture_output=True, check=True).stdout
            _blocks[key] = np.frombuffer(raw, np.uint8).reshape(1024, 1024) >> 4
        else:
            _blocks[key] = None
    return _blocks[key]


def classes(x, y, z=12):
    """The land cover group (0 where there is no data) at each pixel of a tile, in the order the pictures are read."""
    n = 2 ** z
    px = (np.arange(256) + 0.5) / 256
    lon = (x + px) / n * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + px) / n))))
    out = np.zeros((256, 256), np.uint8)
    for j in range(256):
        for i in range(256):
            la, lo = int(np.floor(lat[j])), int(np.floor(lon[i] / 2) * 2)
            b = block(la, lo)
            if b is not None:
                row = min(1023, int((la + 1 - lat[j]) * 1024))
                col = min(1023, int((lon[i] - lo) / 2 * 1024))
                out[j, i] = b[row, col]
    return out.reshape(-1)


if __name__ == "__main__":
    main()
