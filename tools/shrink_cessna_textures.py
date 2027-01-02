#!/usr/bin/env python3
"""Draws the Cessna's biggest cockpit pictures smaller where the screen cannot show the difference, to spare graphics memory.

    python3 tools/shrink_cessna_textures.py            # shrinks public/models/tex/*.webp in place (needs ffmpeg with libwebp)
    python3 tools/shrink_cessna_textures.py --dry-run  # only says what it would do

Each picture below is one radio face, card or glow map that covers a few hundred pixels of the screen at the most (the
default cockpit view at 4K included), drawn on a 1024 pixel map (5 MB of graphics memory with its mipmaps) where 512 (1.3 MB)
is as sharp to the eye. A picture already at or under its target is left alone, so running this twice changes nothing.
The panel and the paints stay at 2048 / 1024: they carry the lettering, and the sharpness of the default view.
The files come from tools/cessna_textures.py (FlightGear's c172p, GPL-2.0, see public/models/CREDITS.txt); this only resizes them.
"""
import os
import subprocess
import sys

TEX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models", "tex")
P = "c172p-Models-"
# file -> (width, height) to draw at, never larger than the file already is.
TARGETS = {
    P + "Interior-Panel-Instruments-kt76a-kt76a.webp": (512, 256),      # the transponder, about 100 px across
    P + "Interior-Panel-Instruments-mag-compass-compass-correction-card.webp": (512, 256),
    P + "interior.webp": (1024, 1024),                                  # the cabin atlas: half of it is blank or painted over by the cabin's own fabrics
    P + "lights.webp": (512, 512),                                      # the lamps' glare decal, a soft blob by night only
}


def size_of(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout.strip().split(",")
    return int(out[0]), int(out[1])


def main():
    dry = "--dry-run" in sys.argv
    saved = 0
    for name, (w, h) in TARGETS.items():
        path = os.path.join(TEX, name)
        if not os.path.exists(path):
            print("missing", name)
            continue
        have = size_of(path)
        if have[0] <= w and have[1] <= h:
            print(f"ok      {have[0]}x{have[1]}  {name}")
            continue
        before = os.path.getsize(path)
        print(f"shrink  {have[0]}x{have[1]} -> {w}x{h}  {name}")
        if dry:
            continue
        tmp = path + ".tmp.webp"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", path, "-vf", f"scale={w}:{h}:flags=lanczos", "-c:v", "libwebp", "-quality", "90",
                        "-compression_level", "6", "-frames:v", "1", "-update", "1", tmp], check=True)
        os.replace(tmp, path)
        saved += before - os.path.getsize(path)
    print(f"{saved / 1024:.0f} KB less on disk")


if __name__ == "__main__":
    main()
