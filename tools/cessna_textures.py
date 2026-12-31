#!/usr/bin/env python3
"""The Cessna 172's pictures at the sharpness the source has, with the maps convert_models.py left out.

    git clone --depth 1 --filter=blob:none --sparse https://github.com/c172p-team/c172p.git .cache/fg/c172p   (GPL-2.0)
    (cd .cache/fg/c172p && git sparse-checkout set --no-cone '/Models/*')
    python3 tools/cessna_textures.py

Needs ffmpeg (through tools/img.py) and numpy. It writes into public/models/tex/ and
public/models/liveries.json, and adds the maps to the material lists c172.json
and c172-cockpit.json (the glb files are not touched: their UVs are the
original ones, so a sharper picture drops straight in).

 * Panel and cabin pictures at 2048 pixels, where convert_models.py shrank them to 1024.
 * FlightGear's normal maps for the fuselage, wing, tail and panel parts (4096 in the
   source, 2048 for the fuselage and 1024 for the rest, to spare graphics memory: the rivets and panel lines are a pixel or two wide, which is what the
   screen can show). Their alpha, which FlightGear reads as shininess, is a flat 255.
 * Its light maps (Effects/interior/lm_*.png) as the glow of the panel and cabin after dark.
 * The grime texture (Effects/exterior/dirt.png, with its alpha), tiled over the paint at a low strength.
 * Four more liveries from the same repository, drawn at 2048 pixels.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import img  # noqa: E402

FG = ".cache/fg/c172p/Models"
OUT = "public/models"
TEX = os.path.join(OUT, "tex")
P = "c172p-Models-"

# id, name shown, folder in the repository. The first is the paint the model has always worn.
LIVERIES = [
    ("N6575E", "Blue and white", "N6575E"),
    ("N35799", "White with green", "N35799"),
    ("N73429", "Weathered grey-green", "N73429"),
    ("PT-IAO", "Bush yellow", "PT-IAO"),
    ("OH-CTL", "Red and white", "OH-CTL"),
]


def save(name, array, quality=86, lossless=False):
    path = os.path.join(TEX, name)
    img.write(array, path, quality, lossless)
    print(f"{name}: {os.path.getsize(path) / 1024:.0f} KB")


def picture(source, name, size, quality=86):
    image = img.read(os.path.join(FG, source), size)
    # Keep the alpha only where the picture really has cut-outs.
    if image[..., 3].min() == 255:
        image = image[..., :3]
    save(name, image, quality)


def normal(source, name, size):
    # Lossless: lossy WebP halves the colour detail, which is all that a normal map is.
    save(name, img.read(os.path.join(FG, source), size, 3), lossless=True)


def glow(name, size, mix):
    """A light map: its channels are the lamps that light each place; `mix` weights them into one warm picture."""
    lm = img.read(os.path.join(FG, "Effects/interior", name), size).astype(np.float32) / 255
    out = sum(lm[..., k:k + 1] * np.array(colour, np.float32) for k, colour in mix)
    return np.clip(out, 0, 1)


def main():
    os.makedirs(TEX, exist_ok=True)
    picture("interior.png", P + "interior.webp", 2048)
    picture("panel.png", P + "panel.webp", 2048)
    # Only the fuselage, with its cowl and panel lines, is worth 2048 pixels; the wing and tail are nearly flat.
    for part, size in (("fuselage", 2048), ("wing", 1024), ("tail", 1024)):
        normal(f"{part}-normal.png", f"{P}{part}-normal.webp", size)
    normal("panel_parts-normal.png", P + "panel-parts-normal.webp", 1024)

    # After dark: the gauge rings glow warm (red channel), the flood lamp reaches the panel (green) and the dome light the cabin (blue).
    save(P + "panel-glow.webp", (glow("lm_panel.png", 1024, [(0, (1, 0.93, 0.8)), (1, (0.55, 0.3, 0.25))]) * 255).astype(np.uint8))
    save(P + "interior-glow.webp", (glow("lm_interior.png", 1024, [(2, (0.55, 0.42, 0.26))]) * 255).astype(np.uint8))
    save(P + "panel-parts-glow.webp", (glow("lm_panel-parts.png", 1024, [(1, (0.7, 0.4, 0.3)), (2, (0.5, 0.4, 0.26))]) * 255).astype(np.uint8))

    # The grime tile: gravel and dust colours, with the alpha saying where it settles.
    save(P + "dirt.webp", img.read(os.path.join(FG, "Effects/exterior/dirt.png"), 256, 4), 70)

    listing = []
    for ident, name, folder in LIVERIES:
        entry = {"id": ident, "name": name}
        for part in ("fuselage", "wing", "tail", "prop"):
            source = os.path.join(FG, "Liveries", folder, part + ".png")
            own = os.path.exists(source)
            entry[part] = f"{P}Liveries-{folder if own else 'N6575E'}-{part}.webp"
            # The paint the model has always worn is kept as shipped (its source is 1024 pixels).
            if own and ident != "N6575E":
                picture(os.path.relpath(source, FG), entry[part], 1024 if part == "prop" else 2048, 84)
        listing.append(entry)
    json.dump(listing, open(os.path.join(OUT, "liveries.json"), "w"), indent=1)

    # Hand the maps to the materials, by the picture each wears.
    maps = {P + f"Liveries-N6575E-{part}.webp": {"normal": f"{P}{part}-normal.webp", "dirt": True} for part in ("fuselage", "wing", "tail")}
    maps[P + "panel-parts.webp"] = {"normal": P + "panel-parts-normal.webp", "glow": P + "panel-parts-glow.webp"}
    maps[P + "panel.webp"] = {"glow": P + "panel-glow.webp"}
    maps[P + "interior.webp"] = {"glow": P + "interior-glow.webp"}
    for model in ("c172", "c172-cockpit"):
        path = os.path.join(OUT, f"{model}.json")
        materials = json.load(open(path))
        for m in materials:
            extra = maps.get(m["map"]) if m["map"] and not m["glass"] and not m.get("decal") else None
            for key in ("normal", "dirt", "glow"):
                m.pop(key, None)
            if extra:
                m.update(extra)
        json.dump(materials, open(path, "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
