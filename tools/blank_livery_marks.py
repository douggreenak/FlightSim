#!/usr/bin/env python3
"""Paints the registration and fleet-number marks out of the 737 livery picture.

The artwork is relettered in code instead (src/registration.ts draws the registration as a sharp decal on the
fuselage, so that every jet can carry its own, and the player's and the gate jets' differ). The fleet number
decals ('823' above the cockpit windows and on the nose gear door placard) were a few blurred pixels.
Only needs ffmpeg. Coordinates are in the 4096 pixel picture; run once on the committed file (it is idempotent:
painting white over white).

    python3 tools/blank_livery_marks.py
"""
import os
import subprocess
import sys
import tempfile

FILE = os.path.join(os.path.dirname(__file__), '..', 'public', 'models', 'tex', 'max-Models-Liveries-9-ASA.webp')
# x, y, width, height: the two registrations (left out of the flag), the '823' over the cockpit, the placard text on the nose gear door and the muddled last glyph of its MAX8.
BOXES = [(1080, 146, 194, 47), (2812, 760, 196, 50), (288, 582, 21, 40), (318, 1229, 151, 64), (219, 1226, 23, 18)]
WHITE = 'white'

def main():
    chain = ','.join(f'drawbox=x={x}:y={y}:w={w}:h={h}:color={WHITE}:t=fill' for x, y, w, h in BOXES)
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, 'livery.png')
        out = os.path.join(tmp, 'out.webp')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', FILE, '-vf', chain, png], check=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '92', '-compression_level', '6', out], check=True)
        os.replace(out, FILE) if os.stat(out).st_dev == os.stat(os.path.dirname(FILE)).st_dev else open(FILE, 'wb').write(open(out, 'rb').read())
    print('wrote', FILE, os.path.getsize(FILE), 'bytes')

if __name__ == '__main__':
    sys.exit(main())
