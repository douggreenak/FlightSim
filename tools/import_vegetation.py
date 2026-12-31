#!/usr/bin/env python3
"""Bakes vegetation class and tree height into a few small static rasters for the ground shader.

Usage: import_vegetation.py [--out public/data/veg] [--blocks 64,-148 ...] [--no-write]

Needs numpy and rasterio (pip install numpy rasterio; no GDAL install is needed). Everything is cached in .cache/veg/
and nothing is downloaded twice:
  * NLCD 2016 Alaska land cover, 30 m, USGS, public domain. The 409 MB zip is fetched once and read in place
    (https://www.mrlc.gov/downloads/sciweb1/shared/mrlc/data-bundles/NLCD_2016_Land_Cover_AK_20200724.zip).
  * Meta / World Resources Institute Canopy Height Maps v2, 10 m mean, CC BY 4.0. Only each tile's 4096 x 4096
    overview (about 32 m on the ground at 65 N) is read, by HTTP range requests, through the COG index; the 200-400 MB
    files are never downloaded whole (s3://dataforgood-fb-data/forests/v2/global/dinov3_global_chm_v2_ml3_10m_mean/).

Output: one 8-bit grey PNG per block of 1 degree of latitude by 2 of longitude, 1024 x 1024 cells (about 108 x 93 m at
65 N), row 0 in the north, named by the south-west corner (v1/n64w148.png), and index.json. A byte is
(group << 4) | height / 3 m (0 to 45 m); 0 is "no data". The groups are in GROUPS below and in src/terrain/vegetation.ts.

Species are inferred, not measured: NLCD has evergreen, deciduous, mixed, shrub, sedge and wetland classes only, so
evergreen forest under 7 m tall (by the canopy height) and woody wetland are black spruce and bog; deciduous forest
beside water is poplar and willow of the floodplain. LANDFIRE EVT, which names species, is not used.
"""
import argparse
import json
import math
import os
import sys
import urllib.request
import zlib

import numpy as np
import rasterio
from rasterio.env import Env

CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.cache', 'veg')
NLCD_URL = 'https://www.mrlc.gov/downloads/sciweb1/shared/mrlc/data-bundles/NLCD_2016_Land_Cover_AK_20200724.zip'
NLCD_ZIP = os.path.join(CACHE, 'NLCD_2016_Land_Cover_AK_20200724.zip')
NLCD_IMG = '/vsizip/' + NLCD_ZIP + '/NLCD_2016_Land_Cover_AK_20200724.img'
CHM_URL = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3_10m_mean/chm/%s.tif'
CHM_ZOOM = 7
CHM_SIDE = 4096

VERSION = 1
N = 1024  # cells along a block's side
LAT_SPAN, LON_SPAN = 1, 2
HEIGHT_STEP = 3  # metres in the low nibble
OVER = 3  # samples per cell side taken from the sources (about 36 m, as fine as NLCD)

NODATA, WATER, WHITE_SPRUCE, BLACK_SPRUCE, BIRCH, POPLAR, MIXED, SHRUB, TUNDRA, FEN, BARREN, ICE, DEVELOPED, CROP = range(14)
GROUPS = ['none', 'water', 'white spruce', 'black spruce / bog forest', 'birch / aspen', 'poplar / floodplain',
          'mixed forest', 'shrub', 'tundra / grass', 'fen / sedge wetland', 'barren', 'snow and ice', 'developed', 'cultivated']
TREES = (WHITE_SPRUCE, BLACK_SPRUCE, BIRCH, POPLAR, MIXED)
WOODY = TREES + (SHRUB,)
DEFAULT_HEIGHT = {WHITE_SPRUCE: 12, BLACK_SPRUCE: 5, BIRCH: 10, POPLAR: 14, MIXED: 10, SHRUB: 1.5}

# NLCD Alaska value -> group. 42 evergreen is split by height and 41 deciduous by water later.
NLCD_GROUP = {11: WATER, 12: ICE, 21: DEVELOPED, 22: DEVELOPED, 23: DEVELOPED, 24: DEVELOPED, 31: BARREN,
              41: BIRCH, 42: WHITE_SPRUCE, 43: MIXED, 51: TUNDRA, 52: SHRUB, 71: TUNDRA, 72: TUNDRA, 73: TUNDRA, 74: TUNDRA,
              81: CROP, 82: CROP, 90: BLACK_SPRUCE, 95: FEN}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- sources

def fetch_nlcd():
    if os.path.exists(NLCD_ZIP) and os.path.getsize(NLCD_ZIP) > 400_000_000:
        return
    os.makedirs(CACHE, exist_ok=True)
    log('downloading NLCD (409 MB, once)')
    part = NLCD_ZIP + '.part'
    urllib.request.urlretrieve(NLCD_URL, part)
    os.replace(part, NLCD_ZIP)


def albers(lat, lon):
    """WGS 84 Albers equal area (standard parallels 55 and 65 N, origin 50 N 154 W), which NLCD Alaska uses."""
    a, f = 6378137.0, 1 / 298.257223563
    e2 = f * (2 - f)
    e = math.sqrt(e2)

    def m(p):
        return np.cos(p) / np.sqrt(1 - e2 * np.sin(p) ** 2)

    def q(p):
        s = np.sin(p)
        return (1 - e2) * (s / (1 - e2 * s * s) - np.log((1 - e * s) / (1 + e * s)) / (2 * e))
    p1, p2, p0 = (math.radians(v) for v in (55, 65, 50))
    n = (m(p1) ** 2 - m(p2) ** 2) / (q(p2) - q(p1))
    c = m(p1) ** 2 + n * q(p1)
    rho0 = a * math.sqrt(c - n * q(p0)) / n
    phi, theta = np.radians(lat), n * np.radians(lon + 154)
    rho = a * np.sqrt(c - n * q(phi)) / n
    return rho * np.sin(theta), rho0 - rho * np.cos(theta)


def check_albers(src):
    from rasterio.warp import transform
    lats, lons = [60.5, 64.8, 66.9], [-151.2, -147.7, -144.1]
    x, y = albers(np.array(lats), np.array(lons))
    rx, ry = transform('EPSG:4326', src.crs, lons, lats)
    err = max(np.abs(x - rx).max(), np.abs(y - ry).max())
    assert err < 1.0, f'Albers formula is {err} m off'


def block_grid(lat0, lon0):
    """Latitude and longitude of every sample row and column of a block, north first."""
    side = N * OVER
    lats = lat0 + LAT_SPAN - (np.arange(side) + 0.5) / side * LAT_SPAN
    lons = lon0 + (np.arange(side) + 0.5) / side * LON_SPAN
    return lats, lons


def read_nlcd(lat0, lon0):
    """NLCD values at each sample of a block (0 outside the data), cached."""
    path = os.path.join(CACHE, f'nlcd-{lat0}_{lon0}.npy')
    if os.path.exists(path):
        return np.load(path)
    fetch_nlcd()
    with Env(GDAL_CACHEMAX=512):
        src = rasterio.open(NLCD_IMG)
        check_albers(src)
        lats, lons = block_grid(lat0, lon0)
        x, y = albers(lats[:, None], lons[None, :])
        t = src.transform
        col = np.floor((x - t.c) / t.a).astype(np.int64)
        row = np.floor((y - t.f) / t.e).astype(np.int64)
        c0, c1 = max(col.min(), 0), min(col.max() + 1, src.width)
        r0, r1 = max(row.min(), 0), min(row.max() + 1, src.height)
        out = np.zeros(col.shape, np.uint8)
        if c1 > c0 and r1 > r0:
            log(f'  reading NLCD window {c1 - c0} x {r1 - r0}')
            win = src.read(1, window=rasterio.windows.Window(c0, r0, c1 - c0, r1 - r0))
            ok = (col >= c0) & (col < c1) & (row >= r0) & (row < r1)
            out[ok] = win[row[ok] - r0, col[ok] - c0]
    np.save(path, out)
    return out


def quadkey(x, y, z):
    return ''.join(str(((x >> i) & 1) | (((y >> i) & 1) << 1)) for i in range(z - 1, -1, -1))


def chm_tile(key):
    """The 4096 overview of a CHMv2 tile as uint8 metres (255 no data), or None if there is no such tile."""
    path = os.path.join(CACHE, f'chm-{key}.npy')
    if os.path.exists(path):
        a = np.load(path)
        return a if a.size > 1 else None
    os.makedirs(CACHE, exist_ok=True)
    try:
        with Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_MULTIPLEX='YES'):
            with rasterio.open(CHM_URL % key) as src:
                assert src.crs.to_epsg() == 3857 and src.width == 32768, 'unexpected CHM grid'
                a = src.read(1, out_shape=(CHM_SIDE, CHM_SIDE))
    except rasterio.errors.RasterioIOError:
        np.save(path, np.zeros(1, np.uint8))
        return None
    np.save(path, a)
    return a


def read_chm(lat0, lon0):
    """Canopy height in metres at each sample of a block (255 where there is none)."""
    lats, lons = block_grid(lat0, lon0)
    n = 2 ** CHM_ZOOM
    ty = (1 - np.arcsinh(np.tan(np.radians(lats))) / math.pi) / 2 * n
    tx = (lons + 180) / 360 * n
    iy, ix = np.floor(ty).astype(int), np.floor(tx).astype(int)
    py = np.minimum(((ty - iy) * CHM_SIDE).astype(int), CHM_SIDE - 1)
    px = np.minimum(((tx - ix) * CHM_SIDE).astype(int), CHM_SIDE - 1)
    out = np.full((len(lats), len(lons)), 255, np.uint8)
    for y in np.unique(iy):
        rows = iy == y
        for x in np.unique(ix):
            cols = ix == x
            tile = chm_tile(quadkey(int(x), int(y), CHM_ZOOM))
            if tile is not None:
                out[np.ix_(rows, cols)] = tile[np.ix_(py[rows], px[cols])]
    return out


# ---------------------------------------------------------------- classes

def cells_of(a):
    """(side, side) samples to (N, N, OVER * OVER)."""
    return a.reshape(N, OVER, N, OVER).transpose(0, 2, 1, 3).reshape(N, N, OVER * OVER)


def mode_filter(cell):
    """Each cell takes the commonest group of its 3 x 3 neighbours if that beats its own: one pass removes the speckle."""
    padded = np.pad(cell, 1, mode='edge')
    counts = np.zeros((14,) + cell.shape, np.uint8)
    for g in range(1, 14):
        hit = padded == g
        counts[g] = sum(hit[i:i + N, j:j + N] for i in range(3) for j in range(3))
    own = np.take_along_axis(counts, cell[None].astype(int), 0)[0]
    return np.where(counts.max(0) > own, counts.argmax(0).astype(np.uint8), cell)


def blur(a):
    p = np.pad(a, 1, mode='edge')
    return sum(p[i:i + N, j:j + N] for i in range(3) for j in range(3)) / 9


def classify(nlcd, chm):
    """(cell groups, cell heights in m, report numbers, mean canopy height of the woody samples) for a block."""
    lut = np.zeros(256, np.uint8)
    for k, v in NLCD_GROUP.items():
        lut[k] = v
    g = lut[nlcd]
    valid = chm != 255
    # Evergreen forest that is short is black spruce; tall is white spruce.
    g[(g == WHITE_SPRUCE) & valid & (chm < 7)] = BLACK_SPRUCE
    G, C, V = cells_of(g), cells_of(np.where(valid, chm, 0)), cells_of(valid)
    counts = np.stack([(G == k).sum(-1, dtype=np.uint8) for k in range(14)])
    water = counts[WATER].copy()
    counts[WATER] = 0
    counts[NODATA] = 0
    cell = counts.argmax(0).astype(np.uint8)
    cell[counts.max(0) == 0] = NODATA
    # A cell that is half water is water; narrow rivers are drawn from the map outlines instead.
    cell[water >= 5] = WATER
    cell[(cell == NODATA) & (water > 0)] = WATER
    woody = np.isin(G, WOODY) & V
    seen = woody.sum(-1)
    mean = np.where(seen > 0, (C * woody).sum(-1) / np.maximum(seen, 1), np.nan)
    # Poplar and willow stand by the water: broadleaf forest within about 200 m of it.
    near = water > 0
    grown = near.copy()
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            grown |= np.roll(np.roll(near, dy, 0), dx, 1)
    tall = np.isnan(mean) | (mean >= 8)
    cell[grown & tall & np.isin(cell, (BIRCH, MIXED))] = POPLAR
    # The canopy height is a cross-check, reported but not acted on: it reads under 1 m over half the stunted bog
    # forest NLCD maps, and the land cover is the better judge of what the stand is.
    report = {'tree_but_bare': int((np.isin(cell, TREES) & (mean < 1.0)).sum()),
              'tall_but_open': int((np.isin(cell, (SHRUB, TUNDRA, FEN)) & (mean >= 8)).sum()),
              'covered': int(np.isfinite(mean).sum())}
    cell = mode_filter(cell)
    height = np.zeros((N, N), np.float32)
    for k, d in DEFAULT_HEIGHT.items():
        height[cell == k] = d
    use = np.isin(cell, WOODY) & np.isfinite(mean)
    height[use] = mean[use]
    # Smooth, so that the file compresses and the canopy does not look like noise at this scale.
    height = blur(blur(height))
    height[~np.isin(cell, WOODY)] = 0
    return cell, height, report, mean


def pack(cell, height):
    steps = np.clip(np.rint(height / HEIGHT_STEP), 0, 15).astype(np.uint8)
    return (cell.astype(np.uint8) << 4) | steps


# ---------------------------------------------------------------- png

def _chunk(kind, data):
    body = kind + data
    return len(data).to_bytes(4, 'big') + body + zlib.crc32(body).to_bytes(4, 'big')


def png(a, colour=False):
    """An 8-bit grey (or RGB) PNG with the best of the five row filters chosen for each row."""
    a = np.ascontiguousarray(a, np.uint8)
    h, w = a.shape[:2]
    px = a.reshape(h, -1)
    bpp = 3 if colour else 1
    left = np.zeros_like(px)
    left[:, bpp:] = px[:, :-bpp]
    up = np.zeros_like(px)
    up[1:] = px[:-1]
    ul = np.zeros_like(px)
    ul[1:, bpp:] = px[:-1, :-bpp]
    cand = [px, px - left, px - up, px - ((left.astype(np.int16) + up) // 2).astype(np.uint8)]
    p = left.astype(np.int16) + up - ul
    pa, pb, pc = np.abs(p - left), np.abs(p - up), np.abs(p - ul)
    pred = np.where((pa <= pb) & (pa <= pc), left, np.where(pb <= pc, up, ul))
    cand.append(px - pred)
    cost = np.stack([np.abs(c.astype(np.int8).astype(np.int16)).sum(1) for c in cand])
    best = cost.argmin(0)
    rows = np.stack(cand)[best, np.arange(h)]
    raw = np.concatenate([best.astype(np.uint8)[:, None], rows], axis=1).tobytes()
    head = w.to_bytes(4, 'big') + h.to_bytes(4, 'big') + bytes([8, 2 if colour else 0, 0, 0, 0])
    return b'\x89PNG\r\n\x1a\n' + _chunk(b'IHDR', head) + _chunk(b'IDAT', zlib.compress(raw, 9)) + _chunk(b'IEND', b'')


def unpng(data):
    """Reads back a grey PNG written by png(), to check it."""
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    pos, idat, w, h = 8, b'', 0, 0
    while pos < len(data):
        n = int.from_bytes(data[pos:pos + 4], 'big')
        kind = data[pos + 4:pos + 8]
        if kind == b'IHDR':
            w, h = int.from_bytes(data[pos + 8:pos + 12], 'big'), int.from_bytes(data[pos + 12:pos + 16], 'big')
        if kind == b'IDAT':
            idat += data[pos + 8:pos + 8 + n]
        pos += 12 + n
    raw = np.frombuffer(zlib.decompress(idat), np.uint8).reshape(h, w + 1)
    out = np.zeros((h, w), np.uint8)
    for r in range(h):
        f, line = raw[r, 0], raw[r, 1:].astype(int)
        prev = out[r - 1].astype(int) if r else np.zeros(w, int)
        cur = [0] * w
        for i in range(w):
            a = cur[i - 1] if i else 0
            b = int(prev[i])
            c = int(prev[i - 1]) if i else 0
            if f == 0:
                pr = 0
            elif f == 1:
                pr = a
            elif f == 2:
                pr = b
            elif f == 3:
                pr = (a + b) // 2
            else:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if pa <= pb and pa <= pc else b if pb <= pc else c
            cur[i] = (int(line[i]) + pr) & 255
        out[r] = cur
    return out


# ---------------------------------------------------------------- main

SPOTS = {'Fairbanks': (64.84, -147.72), 'Nenana': (64.56, -149.09), 'Denali foothills': (63.45, -150.0), 'Tanana flats': (64.55, -147.0)}


def sanity(rasters):
    """Area share of each class in a box of about 50 km round the named places."""
    log('\nArea share by class (box of +-0.25 deg lat, +-0.5 deg lon round each place)')
    log('%-18s' % '' + ''.join('%8s' % GROUPS[k][:7] for k in range(1, 14)))
    for place, (lat, lon) in SPOTS.items():
        sel = []
        for la in np.arange(lat - 0.25, lat + 0.25, 0.005):
            for lo in np.arange(lon - 0.5, lon + 0.5, 0.01):
                key = (math.floor(la), math.floor(lo / LON_SPAN) * LON_SPAN)
                if key in rasters:
                    r = int((key[0] + LAT_SPAN - la) / LAT_SPAN * N)
                    c = int((lo - key[1]) / LON_SPAN * N)
                    sel.append(rasters[key][min(r, N - 1), min(c, N - 1)])
        if sel:
            sel = np.array(sel) >> 4
            log('%-18s' % place + ''.join('%7.1f%%' % (100.0 * (sel == k).mean()) for k in range(1, 14)))


def disagreement_map(cell, mean):
    """.cache/veg/disagree.png: green is forest the canopy height confirms, red is forest it does not see, blue is open
    land it sees tall trees on, black is water and ice."""
    img = np.full((N, N, 3), 70, np.uint8)
    tree = np.isin(cell, TREES)
    img[tree & (mean >= 2)] = (30, 110, 40)
    img[tree & (mean < 2)] = (230, 40, 40)
    img[np.isin(cell, (SHRUB, TUNDRA, FEN)) & (mean >= 8)] = (50, 120, 255)
    img[np.isin(cell, (WATER, ICE))] = (0, 0, 0)
    with open(os.path.join(CACHE, 'disagree.png'), 'wb') as f:
        f.write(png(img, True))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'data', 'veg'))
    ap.add_argument('--blocks', nargs='*', help='lat,lon of south-west corners; default is every block of the region')
    ap.add_argument('--no-write', action='store_true')
    args = ap.parse_args()
    if args.blocks:
        blocks = [tuple(int(v) for v in b.split(',')) for b in args.blocks]
    else:
        blocks = [(la, lo) for la in range(60, 67) for lo in range(-152, -143, 2)]
    out = os.path.join(args.out, f'v{VERSION}')
    os.makedirs(out, exist_ok=True)
    rasters, written, total, checked = {}, [], 0, False
    stats = {'tree_but_bare': 0, 'tall_but_open': 0, 'covered': 0}
    for la, lo in blocks:
        log(f'block {la},{lo}')
        nlcd = read_nlcd(la, lo)
        if not nlcd.any():
            log('  no land cover')
            continue
        cell, height, report, mean = classify(nlcd, read_chm(la, lo))
        for k in stats:
            stats[k] += report[k]
        data = pack(cell, height)
        if not (data >> 4 > WATER).any():
            log('  water only')
            continue
        rasters[(la, lo)] = data
        blob = png(data)
        if not checked:
            assert (unpng(blob) == data).all(), 'PNG does not read back'
            checked = True
        name = f'{"n" if la >= 0 else "s"}{abs(la)}{"e" if lo >= 0 else "w"}{abs(lo)}.png'
        total += len(blob)
        written.append({'lat': la, 'lon': lo, 'file': f'v{VERSION}/{name}', 'bytes': len(blob)})
        log(f'  {name}: {len(blob) / 1024:.0f} KB, woody mean {np.nanmean(mean):.1f} m')
        if not args.no_write:
            with open(os.path.join(out, name), 'wb') as f:
                f.write(blob)
        if (la, lo) == (64, -148):
            disagreement_map(cell, mean)
    sanity(rasters)
    log('\nCanopy height (CHM) against land cover (NLCD): %d woody cells seen by the CHM; %d forest cells with under 1 m of canopy (few trees seen); %d open cells with 8 m or more' % (stats['covered'], stats['tree_but_bare'], stats['tall_but_open']))
    log(f'total {total / 1e6:.2f} MB in {len(written)} files')
    index = {'version': VERSION, 'cells': N, 'latSpan': LAT_SPAN, 'lonSpan': LON_SPAN, 'groups': GROUPS,
             'blocks': [[b['lat'], b['lon'], b['file']] for b in written],
             'sources': ['NLCD 2016 Alaska land cover, USGS (public domain)',
                         'Meta and World Resources Institute Canopy Height Maps v2, CC BY 4.0 (imagery: Vantor/Maxar)']}
    if not args.no_write:
        with open(os.path.join(args.out, 'index.json'), 'w') as f:
            json.dump(index, f, separators=(',', ':'))


if __name__ == '__main__':
    main()
