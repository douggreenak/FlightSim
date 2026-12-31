"""Builds the night-sky pictures and catalogue that the sim loads from public/data/sky/.

  stars.bin       about 9,000 stars brighter than magnitude 6.5, six bytes each
  milkyway.jpg    the Milky Way, 1024 x 512 in right ascension and declination
  moon.jpg        the Moon's near side, 1024 x 512, centred on 0 degrees longitude

Sources, all free to reuse with credit:
  Hipparcos Catalogue (ESA 1997), read through VizieR table I/239: positions, magnitude, colour, proper motion.
  Tycho-2 Catalogue (Hoeg et al. 2000), VizieR table I/259: about 2.4 million fainter stars, only counted and
    summed into a smooth map of starlight (no star is kept), which is where the Milky Way comes from.
  LROC Wide Angle Camera colour mosaic, NASA/GSFC/ASU, from the NASA Scientific Visualization Studio
    "CGI Moon Kit" (svs.gsfc.nasa.gov/4720).
Not used, on purpose: HYG (CC BY-SA) and Gaia-derived maps (CC BY-SA IGO), which do not fit a GPL project cleanly.

Downloads are kept in .cache/sky/ and each is made only once. Needs numpy and ffmpeg.
Run from the repository root:  python3 tools/make_sky_data.py
"""
import http.client
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request

import numpy as np

CACHE = '.cache/sky'
OUT = 'public/data/sky'
# A VizieR mirror that answers when the main one is down; any of them takes the same query.
VIZIER = 'https://vizier.china-vo.org/viz-bin/asu-tsv'
MOON = 'https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/lroc_color_2k.jpg'
UA = {'User-Agent': 'FlightSim-tools/1.0 (open-source flight simulator; sky data build)'}
EPOCH = 2026.0  # Positions are moved from J1991.25 to here with the catalogue's proper motions.
LIMIT = 6.5


def fetch(url, name):
    """Downloads once; a file already in the cache is never asked for again."""
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        print('downloading', name, file=sys.stderr)
        req = urllib.request.Request(url, headers={**UA, 'Accept-Encoding': 'identity'})
        for attempt in range(5):  # The mirror sometimes cuts a long answer short.
            try:
                with urllib.request.urlopen(req, timeout=600) as r, open(path + '.part', 'wb') as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
                break
            except (OSError, http.client.HTTPException) as e:
                print('retrying after', repr(e), file=sys.stderr)
                time.sleep(10 * (attempt + 1))
        else:
            raise SystemExit('could not download ' + name)
        os.replace(path + '.part', path)
    return path


def vizier(table, columns, where, name):
    query = f'{VIZIER}?-source={table}&-out={columns}&{where}&-out.max=unlimited'
    return fetch(query, name)


def table(path):
    """Rows of a VizieR tab-separated answer, without its comment and unit lines."""
    rows = []
    with open(path) as f:
        for line in f:
            if line.startswith('#') or not line.strip():
                continue
            rows.append(line.rstrip('\n').split('\t'))
    return rows[3:]  # Column names, units and the dashed rule.


def number(text, default=np.nan):
    text = text.strip()
    return float(text) if text else default


def stars():
    path = vizier('I/239/hip_main', 'HIP,RAICRS,DEICRS,Vmag,B-V,pmRA,pmDE', f'Vmag=%3C{LIMIT + 0.1}', 'hip.tsv')
    out = []
    for hip, ra, de, v, bv, pmra, pmde in table(path):
        v = number(v)
        if not v < LIMIT:
            continue
        ra, de = number(ra), number(de)
        if not (np.isfinite(ra) and np.isfinite(de)):
            continue  # A few entries have no astrometric solution.
        years = EPOCH - 1991.25
        de2 = de + number(pmde, 0) * years / 3.6e6
        ra2 = ra + number(pmra, 0) * years / 3.6e6 / max(np.cos(np.radians(de)), 0.02)
        out.append((ra2 % 360, de2, v, number(bv, 0.6)))
    out.sort(key=lambda s: s[2])  # Brightest first.
    data = bytearray()
    for ra, de, v, bv in out:
        data += int(round(ra / 360 * 65536) % 65536).to_bytes(2, 'little')
        data += int(round(max(-90, min(90, de)) / 90 * 32767)).to_bytes(2, 'little', signed=True)
        data.append(int(np.clip(round((v + 1.5) * 30), 0, 255)))
        data.append(int(np.clip(round((bv + 0.4) * 100), 0, 255)))
    os.makedirs(OUT, exist_ok=True)
    with open(f'{OUT}/stars.bin', 'wb') as f:
        f.write(data)
    print(len(out), 'stars,', len(data), 'bytes')


def jpeg(rgb, path, quality=3):
    """Writes an 8-bit height x width x 3 array as a JPEG through ffmpeg (quality 2 best, 31 worst)."""
    h, w, _ = rgb.shape
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-i', '-',
           '-q:v', str(quality), '-frames:v', '1', path]
    subprocess.run(cmd, input=np.ascontiguousarray(rgb, np.uint8).tobytes(), check=True)


def smooth(grid, sigma):
    """Gaussian blur of a (dec, ra) grid: wrapping in right ascension, mirrored at the poles."""
    n = int(sigma * 3) + 1
    k = np.exp(-0.5 * (np.arange(-n, n + 1) / sigma) ** 2)
    k /= k.sum()
    padded = np.concatenate([grid[:, -n:], grid, grid[:, :n]], axis=1)
    padded = sum(w * np.roll(padded, s, axis=1) for w, s in zip(k, range(n, -n - 1, -1)))[:, n:-n]
    padded = np.pad(padded, ((n, n), (0, 0)), mode='reflect')
    return sum(w * np.roll(padded, s, axis=0) for w, s in zip(k, range(n, -n - 1, -1)))[n:-n]


def milky_way():
    W, H = 1024, 512
    flux_v = np.zeros((H, W))
    flux_b = np.zeros((H, W))
    count = np.zeros((H, W))
    for lo in range(-90, 90, 10):
        # Stars brighter than 6.5 are drawn one by one, so only fainter ones add to the glow.
        where = f'DEmdeg=%3E={lo}%26%3C{lo + 10}&VTmag=%3E{LIMIT}'
        path = vizier('I/259/tyc2', 'RAmdeg,DEmdeg,BTmag,VTmag', where, f'tyc2_{lo:+03d}.tsv')
        rows = [r for r in table(path) if len(r) == 4]
        a = np.array([[number(x) for x in r] for r in rows])
        a = a[np.isfinite(a).all(axis=1)]
        ix = np.clip((a[:, 0] / 360 * W).astype(int), 0, W - 1)
        iy = np.clip(((a[:, 1] + 90) / 180 * H).astype(int), 0, H - 1)
        np.add.at(count, (iy, ix), 1)
        np.add.at(flux_v, (iy, ix), 10 ** (-0.4 * a[:, 3]))
        np.add.at(flux_b, (iy, ix), 10 ** (-0.4 * a[:, 2]))
        print(lo, len(a), 'faint stars', file=sys.stderr)
    # Per unit of sky: cells near the poles cover less of it.
    dec = np.radians((np.arange(H) + 0.5) / H * 180 - 90)
    area = np.cos(dec)[:, None].clip(0.02)
    # How many faint stars there are, not how bright they add up: a few bright ones would otherwise
    # light single cells. The count falls off where dust hides the stars behind it, which is what the dark lanes are.
    sv = smooth(count, 2.6) / area
    sb = smooth(flux_b, 6.0) / area
    sf = smooth(flux_v, 6.0) / area
    # Near the poles a cell is a thin sliver and the counts are noise: there the picture is the row's own average,
    # so that no rays run out from the pole.
    lat = np.abs(np.degrees(dec))[:, None]
    pole = np.clip((lat - 62) / 22, 0, 1)
    pole = pole * pole * (3 - 2 * pole)
    sv = sv * (1 - pole) + smooth(sv, 1.0).mean(axis=1, keepdims=True) * pole
    # Round the pole a degree of sky is many cells of right ascension wide: blur those rows more, so that the
    # picture is as smooth across the sky there as elsewhere.
    spread = 1 / np.cos(dec).clip(0.05) - 1
    freq = np.fft.rfftfreq(W)[None, :]
    sv = np.fft.irfft(np.fft.rfft(sv, axis=1) * np.exp(-2 * np.pi ** 2 * (2.6 * spread[:, None]) ** 2 * freq ** 2), n=W, axis=1)
    log = np.log10(sv.clip(1e-9))
    lo_, hi_ = np.percentile(log, 8), np.percentile(log, 99.7)
    level = np.clip((log - lo_) / (hi_ - lo_), 0, 1)
    # Dark sky stays dark, and only the band carries light.
    level = level ** 1.9
    ratio = (sb / (sf + 1e-12)).clip(0.6, 1.4)
    t = np.clip((ratio - 0.8) / 0.4, 0, 1)[..., None]  # 0 warm and yellow, 1 blue.
    tint = np.array([1.0, 0.95, 0.88]) * (1 - t) + np.array([0.88, 0.94, 1.0]) * t
    rgb = (level[..., None] * tint * 255).clip(0, 255)
    # The picture has dec +90 at the top, as WebGL reads a flipped texture.
    jpeg(rgb[::-1], f'{OUT}/milkyway.jpg', 4)
    print('milkyway', os.path.getsize(f'{OUT}/milkyway.jpg'), 'bytes')


def moon():
    src = fetch(MOON, 'lroc_color_2k.jpg')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-vf', 'scale=1024:512:flags=lanczos', '-q:v', '4', f'{OUT}/moon.jpg'], check=True)
    print('moon', os.path.getsize(f'{OUT}/moon.jpg'), 'bytes')


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    which = sys.argv[1:] or ['stars', 'moon', 'milkyway']
    for step in which:
        {'stars': stars, 'moon': moon, 'milkyway': milky_way}[step]()
