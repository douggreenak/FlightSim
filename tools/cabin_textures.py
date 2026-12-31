#!/usr/bin/env python3
"""Seamless fabric, carpet, vinyl and headliner pictures for the Cessna's cabin, drawn here (no downloads).

    python3 tools/cabin_textures.py

Needs ffmpeg (through tools/img.py) and numpy. The pictures are made from noise and woven or
pebbled patterns that wrap at their edges, so they tile; they are the author's own work and
carry no licence of their own beyond the project's. For each surface it writes

 * public/models/tex/cabin-<name>.webp          the grey colour (tinted in the simulator by the cabin's colours)
 * public/models/tex/cabin-<name>-normal.webp   a tangent-space normal map of the same weave or grain

at 256 pixels (about 20 KB and 40 KB each). src/aircraft3d.ts (`CABIN_SURFACES`) says which wears which.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import img  # noqa: E402

TEX = "public/models/tex"
N = 256
rng = np.random.default_rng(172)


def blur(a, r):
    """A wrapping box-ish blur by FFT: keeps the picture seamless."""
    f = np.fft.fft2(a)
    ky = np.fft.fftfreq(a.shape[0])[:, None]
    kx = np.fft.fftfreq(a.shape[1])[None, :]
    return np.real(np.fft.ifft2(f * np.exp(-(kx * kx + ky * ky) * (2 * np.pi * r) ** 2 / 2)))


def noise(r, seed=None):
    """Smooth noise about 0 with unit spread, features about r pixels across."""
    g = np.random.default_rng(seed) if seed is not None else rng
    a = blur(g.standard_normal((N, N)), r)
    return a / a.std()


def norm01(a):
    return (a - a.min()) / (a.max() - a.min())


def normal_map(height, strength):
    """Tangent-space normal (RGB, 128 = flat) from a height picture in 0..1, wrapping at the edges."""
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.5 * strength
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.5 * strength
    n = np.dstack([-dx, dy, np.ones_like(dx)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).astype(np.uint8)


def grey(v):
    v = np.clip(v, 0, 1)
    return (np.dstack([v, v, v]) * 255).astype(np.uint8)


def save(name, albedo, height, strength, quality=82):
    for suffix, array, q in (("", albedo, quality), ("-normal", normal_map(height, strength), 90)):
        path = os.path.join(TEX, f"cabin-{name}{suffix}.webp")
        img.write(array, path, q)
        print(f"{os.path.basename(path)}: {os.path.getsize(path) / 1024:.0f} KB")


def tweed():
    """Seat cloth: a twill weave of slubby yarn, 4 pixels to a thread, with a few darker flecks."""
    y, x = np.mgrid[0:N, 0:N]
    cell = 4
    u, v = (x // cell), (y // cell)
    # 2-over-2 twill: the warp is on top where (u + v) mod 4 < 2.
    top = ((u + v) % 4) < 2
    fx, fy = (x % cell + 0.5) / cell, (y % cell + 0.5) / cell
    # Each thread is a rounded rod, along y where the warp is up, along x where the weft is.
    rod = np.where(top, np.sin(np.pi * fx), np.sin(np.pi * fy))
    # Yarn thickness varies thread by thread.
    thread = rng.random((N // cell, N // cell))
    slub = thread[v, u]
    height = 0.55 * rod + 0.25 * slub + 0.12 * noise(1.2)
    fleck = (rng.random((N // 2, N // 2)) > 0.93).astype(float)
    fleck = np.kron(fleck, np.ones((2, 2)))
    albedo = 0.72 + 0.18 * (rod - 0.5) + 0.12 * (slub - 0.5) + 0.015 * noise(10) - 0.2 * fleck * (0.5 + 0.5 * rng.random((N, N)))
    save("tweed", grey(albedo), norm01(height), 4.0)


def carpet():
    """Cut-loop carpet: many tiny tufts, darker between them, a little longer-range patchiness."""
    tufts = blur(rng.standard_normal((N, N)), 1.1)
    tufts = tufts / tufts.std()
    height = norm01(tufts + 0.5 * noise(2.5) + 0.15 * noise(20))
    albedo = 0.45 + 0.5 * height ** 1.3 + 0.06 * noise(8) + 0.05 * (rng.random((N, N)) - 0.5)
    save("carpet", grey(albedo), height, 3.0)


def vinyl():
    """Moulded vinyl and leatherette: a pebble grain of cells with creased edges."""
    pts = rng.random((2600, 2)) * N
    y, x = np.mgrid[0:N, 0:N].astype(np.float32)
    d1 = np.full((N, N), 1e9, np.float32)
    d2 = np.full((N, N), 1e9, np.float32)
    for px, py in pts:
        dx = np.abs(x - px)
        dx = np.minimum(dx, N - dx)
        dy = np.abs(y - py)
        dy = np.minimum(dy, N - dy)
        d = np.sqrt(dx * dx + dy * dy)
        d2 = np.minimum(d2, np.maximum(d1, d))
        d1 = np.minimum(d1, d)
    edge = np.clip((d2 - d1) / 1.6, 0, 1)  # 0 on a crease, 1 in the middle of a cell
    height = norm01(edge ** 0.6 + 0.12 * noise(1.0))
    albedo = 0.86 + 0.06 * (edge - 0.5) + 0.02 * noise(14) - 0.05 * (1 - edge) ** 2
    save("vinyl", grey(albedo), height, 1.6)


def headliner():
    """Ceiling cloth: a fine felt with a faint grid of stitched-in pinholes."""
    y, x = np.mgrid[0:N, 0:N]
    felt = noise(0.9)
    holes = ((x % 8 == 3) & (y % 8 == 3)).astype(float)
    holes = blur(holes, 0.8)
    holes /= holes.max()
    height = norm01(felt - 1.2 * holes)
    albedo = 0.86 + 0.07 * felt + 0.03 * noise(16) - 0.25 * holes
    save("headliner", grey(albedo), height, 2.2)


if __name__ == "__main__":
    os.makedirs(TEX, exist_ok=True)
    tweed()
    carpet()
    vinyl()
    headliner()
