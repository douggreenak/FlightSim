"""Builds the night-sky pictures and catalogue that the sim loads from public/data/sky/.

  stars.bin       about 9,000 stars brighter than magnitude 6.5, six bytes each
  milkyway.jpg    the Milky Way, 2048 x 1024 in right ascension and declination, a model made in code (no download)
  moon.jpg        the Moon's near side, 1024 x 512, centred on 0 degrees longitude

Sources, all free to reuse with credit:
  Hipparcos Catalogue (ESA 1997), read through VizieR table I/239: positions, magnitude, colour, proper motion.
  The Milky Way picture is drawn by this script from a model of the Galaxy: the disc, bulge and big star clouds, and the
    dust lanes (the Great Rift, the Pipe Nebula, the Rho Ophiuchi cloud, the Coalsack and others) placed at their published galactic
    coordinates, with the Andromeda galaxy and the Magellanic Clouds at theirs. Nothing is copied from a photograph or a survey map.
    (An earlier version summed Tycho-2 star counts, VizieR I/259; it was too blocky and is no longer used.)
  LROC Wide Angle Camera colour mosaic, NASA/GSFC/ASU, from the NASA Scientific Visualization Studio
    "CGI Moon Kit" (svs.gsfc.nasa.gov/4720).
Not used, on purpose: HYG (CC BY-SA) and Gaia-derived maps (CC BY-SA IGO), which do not fit a GPL project cleanly.

Downloads (stars, moon) are kept in .cache/sky/ and each is made only once. Needs numpy and ffmpeg.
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


# Equatorial (J2000) to galactic axes: rows are the galactic x (toward the centre), y and z (north galactic pole) in equatorial axes.
TO_GALACTIC = np.array([
    [-0.0548755604, -0.8734370902, -0.4838350155],
    [0.4941094279, -0.4448296300, 0.7469822445],
    [-0.8676661490, -0.1980763734, 0.4559837762],
])


class Noise3:
    """Smooth 3-D value noise (periodic lattice of 64, seeded) for the Milky Way's cloud and dust structure."""

    def __init__(self, seed):
        self.grid = np.random.default_rng(seed).random((64, 64, 64))

    def __call__(self, p):
        i = np.floor(p).astype(int)
        f = p - i
        u = f * f * (3 - 2 * f)
        out = 0
        for dx in (0, 1):
            for dy in (0, 1):
                for dz in (0, 1):
                    w = (u[..., 0] if dx else 1 - u[..., 0]) * (u[..., 1] if dy else 1 - u[..., 1]) * (u[..., 2] if dz else 1 - u[..., 2])
                    out = out + w * self.grid[(i[..., 0] + dx) % 64, (i[..., 1] + dy) % 64, (i[..., 2] + dz) % 64]
        return out


def fbm(noise, p, octaves, gain=0.55):
    """Fractal noise in 0..1 (each octave twice as fine, with an offset so that the octaves do not line up)."""
    total, amp, norm = 0, 1.0, 0
    for o in range(octaves):
        total = total + amp * noise(p * (2.03 ** o) + 17.3 * o)
        norm += amp
        amp *= gain
    return total / norm


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def wrap(x):
    """Degrees to -180..180."""
    return (x + 180) % 360 - 180


def blob(l, b, l0, b0, sl, sb=None):
    """A Gaussian patch of sky at galactic (l0, b0), widths in degrees."""
    sb = sl if sb is None else sb
    return np.exp(-0.5 * ((wrap(l - l0) / sl) ** 2 + ((b - b0) / sb) ** 2))


def milky_way():
    """A model of the Milky Way as seen from the Sun, made in galactic longitude and latitude and written in right ascension and declination.

    No download: the band is a thin disc that is brightest toward the centre (Sagittarius), with a bulge, the big star clouds
    (Sagittarius, Scutum, Cygnus, Norma, Carina), broken-up patchy structure, and the dust that hides the stars behind it: the Great Rift
    down the middle of the band from Cygnus to Sagittarius, the Pipe Nebula, the Rho Ophiuchi cloud, the Coalsack and the Taurus and
    Cepheus clouds. The Andromeda galaxy is drawn where it is. Colour runs from warm white at the centre to blue-white in the disc.
    The picture is smooth, in 2048 x 1024 (0.18 degrees a pixel), made gentle to the eye and stored as sRGB so that its dark levels do not band.
    """
    W, H = 2048, 1024
    ra = (np.arange(W) + 0.5) / W * 360
    dec = (np.arange(H) + 0.5) / H * 180 - 90
    RA, DEC = np.meshgrid(np.radians(ra), np.radians(dec))
    eq = np.stack([np.cos(DEC) * np.cos(RA), np.cos(DEC) * np.sin(RA), np.sin(DEC)], axis=-1)
    g = eq @ TO_GALACTIC.T
    l = np.degrees(np.arctan2(g[..., 1], g[..., 0]))
    b = np.degrees(np.arcsin(np.clip(g[..., 2], -1, 1)))
    ab = np.abs(b)

    noise = Noise3(7)
    # Structure lives in (l, b) drawn on a cylinder, stretched along the plane (features about twice as long as tall),
    # and is calmed toward the galactic poles where longitude stops meaning anything.
    R = 57.3 / 9.0
    lr = np.radians(l)
    cyl = np.stack([R * np.cos(lr), R * np.sin(lr), b / 4.5], axis=-1)
    poles = 1 - smoothstep(55, 80, ab)
    cloud = fbm(noise, cyl, 6)
    fine = fbm(noise, cyl * 3.1 + 40, 4)

    # The disc: brightest at the centre and thinning away from it, brighter in the inner Galaxy than toward the anticentre.
    inner = 0.30 + 0.70 * (0.5 + 0.5 * np.cos(np.radians(l))) ** 1.3
    height = 4.2 + 2.0 * inner
    disc = inner * np.exp(-(ab / height) ** 1.4) * (0.62 + 0.9 * (cloud - 0.5) * poles + 0.35 * (fine - 0.5) * poles)
    disc = np.clip(disc, 0, None)
    # The bulge round the centre and the big star clouds.
    bulge = 0.95 * blob(l, b, 0, 0, 13, 7) ** 1.0
    clouds = (1.25 * blob(l, b, 3, -1.5, 7, 3.2) + 0.55 * blob(l, b, 14, -0.5, 6, 2.6) + 0.85 * blob(l, b, 27, -0.6, 3.0, 2.0)
              + 0.65 * blob(l, b, 78, 0.8, 7, 2.6) + 0.55 * blob(l, b, 331, 0, 5, 2.4) + 0.45 * blob(l, b, 287, -0.8, 5, 2.2)
              + 0.35 * blob(l, b, 104, -0.5, 6, 2.0))
    light = disc + bulge * (0.7 + 0.5 * cloud) + clouds * (0.55 + 0.9 * fine) * np.exp(-ab / 6.0)

    # Dust: the Great Rift splits the band from Cygnus to Sagittarius, broken into cloudy lumps; on top of it named dark clouds.
    rift_centre = 1.4 + 2.2 * np.sin(np.radians(l * 1.3 + 15))
    rift_strength = 1.9 * np.exp(-0.5 * (wrap(l - 20) / 45) ** 2) + 0.5 * np.exp(-0.5 * (wrap(l - 190) / 60) ** 2)
    rift_lump = smoothstep(0.32, 0.62, fbm(noise, cyl * 1.4 + 90, 5))
    dust = rift_strength * np.exp(-0.5 * ((b - rift_centre) / 2.0) ** 2) * (0.25 + 0.95 * rift_lump)
    # Fine dark filaments along the disc.
    dust += 0.7 * smoothstep(0.55, 0.78, fbm(noise, cyl * np.array([1.0, 1.0, 1.7]) + 200, 5)) * np.exp(-ab / 5.0)
    dust += 2.2 * blob(l, b, 303, -1.5, 3.4, 2.4) + 1.5 * blob(l, b, 0.5, 5.0, 5.0, 1.6) + 1.3 * blob(l, b, 354, 16, 5.5, 4.5)
    dust += 0.9 * blob(l, b, 172, -15, 8, 5) + 0.9 * blob(l, b, 105, 15, 9, 5) + 1.1 * blob(l, b, 32, 3.2, 6, 1.4)
    dust += 0.8 * blob(l, b, 18, 6, 4, 2.5) + 0.8 * blob(l, b, 330, 4, 5, 2.0)
    through = np.exp(-dust)

    level = light * through
    # The Andromeda galaxy (RA 0h42.7m, Dec +41.3), an ellipse a few degrees long tilted on the sky, and the Magellanic Clouds.
    def galaxy(ra0, dec0, a, c, angle, amp):
        dx = (wrap(np.degrees(RA) - ra0)) * np.cos(np.radians(dec0))
        dy = np.degrees(DEC) - dec0
        ca, sa = np.cos(np.radians(angle)), np.sin(np.radians(angle))
        u, v = dx * ca + dy * sa, -dx * sa + dy * ca
        return amp * np.exp(-0.5 * ((u / a) ** 2 + (v / c) ** 2))
    extra = galaxy(10.68, 41.27, 1.2, 0.32, 40, 0.30) + galaxy(10.68, 41.27, 0.25, 0.18, 40, 0.45)
    extra += galaxy(80.9, -69.8, 3.2, 2.2, 0, 0.32) + galaxy(13.2, -72.8, 1.4, 1.0, 0, 0.26)
    level = level + extra

    # Normalise so that the brightest part of the band (not the nearly-point galaxy cores) is 1.
    level = level / np.percentile(level, 99.7)
    # A soft shoulder (1 stays 1) keeps the centre and the galaxy cores from clipping flat.
    level = 1.5 * np.clip(level, 0, 3) / (1 + 0.5 * np.clip(level, 0, 3))
    # Colour: warm white near the centre and in the bulge, blue-white elsewhere, a little red at the edge of dust.
    warm = np.clip(0.9 * blob(l, b, 0, 0, 30, 12) + 0.4 * blob(l, b, 3, -1.5, 9, 4), 0, 1)[..., None]
    tint = np.array([0.80, 0.89, 1.0]) * (1 - warm) + np.array([1.0, 0.93, 0.80]) * warm
    edge = np.clip(1 - through, 0, 1) * through * 4
    tint = tint * (1 + edge[..., None] * np.array([0.10, -0.02, -0.14]))
    rgb_lin = level[..., None] * tint
    rgb_lin = np.clip(rgb_lin, 0, 1)
    srgb = np.where(rgb_lin <= 0.0031308, rgb_lin * 12.92, 1.055 * rgb_lin ** (1 / 2.4) - 0.055)
    # Dither before rounding (about one code) so that no contour shows in the dark gradients.
    srgb = srgb + (np.random.default_rng(3).random(srgb.shape) - 0.5) / 255
    rgb = (np.clip(srgb, 0, 1) * 255 + 0.5).astype(np.uint8)
    # The picture has dec +90 at the top, as WebGL reads a flipped texture.
    jpeg(rgb[::-1], f'{OUT}/milkyway.jpg', 3)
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
