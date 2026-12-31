#!/usr/bin/env python3
"""Converts FlightGear aircraft models (AC3D) to glTF for the browser.

    git clone https://github.com/c172p-team/c172p.git .cache/fg/c172p      (GPL-2.0)
    git clone https://github.com/REXO-77/737-MAX.git .cache/fg/max         (GPL-2.0)
    python3 tools/convert_models.py

Moving parts become named nodes placed at their hinges. Colours and textures are
described in the material names' companion list (public/models/<name>.json).
Needs ImageMagick for the textures and numpy for the soft shade in the cockpits. The Cessna's
sharper pictures, maps and paints are then made by tools/cessna_textures.py (run from here).
"""
import json
import math
import os
import re
import struct
import subprocess
import sys
import xml.etree.ElementTree as ET

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import occlusion  # noqa: E402
import night_glow  # noqa: E402
import tail_paint  # noqa: E402
from shorten import shorten  # noqa: E402

FG = ".cache/fg"
OUT = "public/models"
IDENTITY = (1, 0, 0, 0, 1, 0, 0, 0, 1)


def mat_mul(a, b):
    return tuple(sum(a[r * 3 + k] * b[k * 3 + c] for k in range(3)) for r in range(3) for c in range(3))


def apply(m, t, v):
    return (m[0] * v[0] + m[1] * v[1] + m[2] * v[2] + t[0],
            m[3] * v[0] + m[4] * v[1] + m[5] * v[2] + t[1],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2] + t[2])


def read_ac(path, matrix, offset, out):
    """Appends every polygon object in an .ac file, with its transforms applied."""
    with open(path, encoding="latin-1") as f:
        assert f.readline().startswith("AC3D"), path
        materials = []
        line = f.readline()
        while line.startswith("MATERIAL"):
            parts = line.split()
            rgb = parts[parts.index("rgb") + 1:][:3]
            trans = parts[parts.index("trans") + 1]
            materials.append((tuple(round(float(x), 3) for x in rgb), round(float(trans), 3)))
            line = f.readline()

        def read_object(matrix, offset, groups):
            o = {"name": "", "texture": None, "crease": 45.0, "verts": [], "surfaces": [], "rep": (1, 1), "off": (0, 0)}
            rot, loc = IDENTITY, (0, 0, 0)
            while True:
                words = f.readline().split()
                if not words:
                    continue
                key = words[0]
                if key == "name":
                    o["name"] = " ".join(words[1:]).strip('"')
                elif key == "data":
                    f.read(int(words[1]))
                    f.readline()
                elif key == "texture":
                    o["texture"] = os.path.join(os.path.dirname(path), " ".join(words[1:]).strip('"'))
                elif key == "texrep":
                    o["rep"] = (float(words[1]), float(words[2]))
                elif key == "texoff":
                    o["off"] = (float(words[1]), float(words[2]))
                elif key == "crease":
                    o["crease"] = float(words[1])
                elif key == "rot":
                    rot = tuple(map(float, words[1:10]))
                elif key == "loc":
                    loc = tuple(map(float, words[1:4]))
                elif key == "numvert":
                    o["verts"] = [tuple(map(float, f.readline().split()[:3])) for _ in range(int(words[1]))]
                elif key == "numsurf":
                    for _ in range(int(words[1])):
                        flags, mat = 0, 0
                        while True:
                            s = f.readline().split()
                            if s[0] == "SURF":
                                flags = int(s[1], 16)
                            elif s[0] == "mat":
                                mat = int(s[1])
                            elif s[0] == "refs":
                                refs = []
                                for _ in range(int(s[1])):
                                    r = f.readline().split()
                                    refs.append((int(r[0]), float(r[1]), float(r[2])))
                                if flags & 0x0F == 0 and len(refs) >= 3:
                                    o["surfaces"].append((flags, materials[mat], refs))
                                break
                elif key == "kids":
                    here = mat_mul(matrix, rot)
                    at = apply(matrix, offset, loc)
                    if o["verts"] and o["surfaces"]:
                        o["groups"] = groups
                        o["verts"] = [apply(here, at, v) for v in o["verts"]]
                        out.append(o)
                    for _ in range(int(words[1])):
                        f.readline()  # OBJECT ...
                        read_object(here, at, groups + (o["name"],))
                    return

        read_object(matrix, offset, ())


def animations(root, path, offset, wanted):
    """The moving parts a model file describes, as (object names, step) pairs.

    Only those driven by a property in `wanted` are kept. Points and directions
    are turned into the simulator's right, up, aft.
    """
    trees = [root] + [ET.parse(os.path.join(os.path.dirname(path), e.get("include"))).getroot()
                      for e in root.iter() if e.get("include", "").endswith("animation-common.xml")]
    params = {c.tag: (c.text or "").strip() for p in root.findall("params") for c in p}

    def number(node, name, fallback=0.0):
        text = None if node is None else node.findtext(name)
        return float(text) if text and text.strip() else fallback

    def place(x, y, z):
        return to_world((offset[0] + x, offset[1] + z, offset[2] - y))

    found = []
    for a in (a for tree in trees for a in tree.findall("animation")):
        kind, prop = a.findtext("type"), a.find("property")
        if prop is None or kind not in ("rotate", "translate", "spin", "knob", "slider"):
            continue
        # An alias names a place under the file's parameters, which holds the real property.
        alias = prop.get("alias", "")
        target = root.findtext(alias.strip("/")) if alias else None
        name = (prop.text or "").strip() or (target or "").strip() or params.get(alias.rsplit("/", 1)[-1], "")
        name = name.lstrip("/")
        if name not in wanted:
            continue
        # Knobs and sliders turn or slide as their rotate and translate kin do.
        kind = {"knob": "rotate", "slider": "translate"}.get(kind, kind)
        step = {"k": kind[0], "v": name, "f": number(a, "factor", 1.0),
                "o": number(a, "offset-deg") + number(a, "offset-m")}
        table = a.find("interpolation")
        if table is not None:
            step["tab"] = sorted([number(e, "ind"), number(e, "dep")] for e in table.findall("entry"))
        axis, centre = a.find("axis"), a.find("center")
        if axis is not None and axis.find("x1-m") is not None:
            one = [number(axis, f"{c}1-m") for c in "xyz"]
            two = [number(axis, f"{c}2-m") for c in "xyz"]
            point, way = place(*one), sub(place(*two), place(*one))
        else:
            way = to_world(tuple(number(axis, c) for c in ("x", "z")) + (-number(axis, "y"),))
            point = place(*(number(centre, f"{c}-m") for c in "xyz"))
        length = math.sqrt(sum(x * x for x in way)) or 1
        step["a"] = [round(x / length, 5) for x in way]
        if kind != "translate":
            step["p"] = [round(x, 4) for x in point]
        found.append(([(o.text or "").strip() for o in a.findall("object-name")], step))
    return found


def read_xml_model(path, offset, out, skip, seen=(), wanted=(), mesh=None):
    """Follows a FlightGear model file and the models it includes."""
    if path.endswith(".ac"):
        read_ac(path, IDENTITY, offset, out)
        return
    if path in seen:
        return
    root = ET.parse(path).getroot()

    def moved(o, base):
        """FlightGear offsets are aft, right, up; the .ac files are aft, up, left."""
        get = lambda n: float((o.findtext(n) if o is not None else None) or 0)
        return (base[0] + get("x-m"), base[1] + get("z-m"), base[2] - get("y-m")), math.radians(get("pitch-deg"))

    # A file may shift its own contents.
    offset, _ = moved(root.find("offsets"), offset)

    def resolve(ref):
        ref = ref.strip()
        if ref.startswith("Aircraft/c172p/"):
            return os.path.join(FG, "c172p", ref[len("Aircraft/c172p/"):])
        if ref.startswith("Aircraft/737-MAX/"):
            return os.path.join(FG, "max", ref[len("Aircraft/737-MAX/"):])
        return None if ref.startswith("Aircraft/") else os.path.join(os.path.dirname(path), ref)

    first = len(out)
    own = root.findtext("path")
    own = os.path.join(FG, mesh) if mesh else own and resolve(own)
    if own:
        read_ac(own, IDENTITY, offset, out)
    for model in root.findall("model"):
        ref = resolve(model.findtext("path") or "")
        if not ref or not os.path.exists(ref) or re.search(skip, ref):
            continue
        at, pitch = moved(model.find("offsets"), offset)
        if pitch:
            inner = []
            read_xml_model(ref, (0, 0, 0), inner, skip, seen + (path,), wanted)
            c, s = math.cos(pitch), math.sin(pitch)
            turn = (c, s, 0, -s, c, 0, 0, 0, 1)
            for item in inner:
                item["verts"] = [apply(turn, at, v) for v in item["verts"]]
                out.append(item)
        else:
            read_xml_model(ref, at, out, skip, seen + (path,), wanted)
    # A file's animations reach everything it brought in, outside those of the files within.
    mine = animations(root, path, offset, set(wanted))
    for o in out[first:]:
        names = {o["name"], *o["groups"]}
        o["anim"] = [step for objects, step in mine if names.intersection(objects)] + o.get("anim", [])


def to_world(v):
    """AC3D (aft, up, left) to the simulator (right, up, aft)."""
    return (-v[2], v[1], v[0])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def normal_of(points):
    """Newell's method, which copes with polygons that are not quite flat."""
    n = [0.0, 0.0, 0.0]
    for a, b in zip(points, points[1:] + points[:1]):
        n[0] += (a[1] - b[1]) * (a[2] + b[2])
        n[1] += (a[2] - b[2]) * (a[0] + b[0])
        n[2] += (a[0] - b[0]) * (a[1] + b[1])
    length = math.sqrt(sum(x * x for x in n))
    return (n[0] / length, n[1] / length, n[2] / length) if length else (0.0, 1.0, 0.0)


def thin(groups, cell):
    """Merges vertices closer than `cell` metres and drops the triangles that vanish."""
    for group in groups.values():
        snapped = [tuple(round(x / cell) for x in v[0]) for v in group["vertices"]]
        lookup, vertices, indices, seen = {}, [], [], set()
        for i in range(0, len(group["indices"]), 3):
            corners = group["indices"][i:i + 3]
            keys = [snapped[c] for c in corners]
            if len(set(keys)) < 3 or tuple(sorted(keys)) in seen:
                continue
            seen.add(tuple(sorted(keys)))
            for c, key in zip(corners, keys):
                p, n, uv = group["vertices"][c]
                full = (key, round(uv[0], 1), round(uv[1], 1))
                if full not in lookup:
                    lookup[full] = len(vertices)
                    vertices.append((p, n, uv))
                indices.append(lookup[full])
        group["vertices"], group["indices"] = vertices, indices
    for key in [k for k, g in groups.items() if not g["indices"]]:
        del groups[key]


def build(objects, parts, hinges, textures, materials, moving, finish=()):
    """Groups triangles by moving part and material, with smoothed normals."""
    groups = {}
    for o in objects:
        part = next((name for name, pattern in parts if re.search(pattern, o["name"])), "body")
        if o.get("anim"):  # Everything that moves in the same way shares a node.
            chain = json.dumps(o["anim"], separators=(",", ":"))
            part = moving.setdefault(chain, f"anim{len(moving)}")
        verts = [to_world(v) for v in o["verts"]]
        faces = []
        for flags, material, refs in o["surfaces"]:
            faces.append((flags, material, refs, normal_of([verts[r[0]] for r in refs])))
        around = {}
        for i, (_, _, refs, _) in enumerate(faces):
            for r in refs:
                around.setdefault(r[0], []).append(i)
        limit = math.cos(math.radians(o["crease"]))
        coat = next((c for pattern, c in finish if re.search(pattern, o["name"])), None)
        for i, (flags, (rgb, trans), refs, normal) in enumerate(faces):
            texture, decal = textures(o["texture"]) if o["texture"] else (None, False)
            glass = trans > 0.01 or bool(re.search(r"glas|window|windshield", o["name"], re.I))
            key = (texture, (1, 1, 1) if texture else rgb, round(1 - trans, 2), glass, decal, coat)
            mat = materials.setdefault(key, len(materials))
            corners = []
            for index, u, v in refs:
                n = normal
                if flags & 0x10:  # Smooth: average with neighbours that are nearly in line.
                    total = [0.0, 0.0, 0.0]
                    for j in around[index]:
                        other = faces[j][3]
                        if sum(a * b for a, b in zip(normal, other)) >= limit:
                            total = [a + b for a, b in zip(total, other)]
                    length = math.sqrt(sum(x * x for x in total)) or 1
                    n = (total[0] / length, total[1] / length, total[2] / length)
                uv = (u * o["rep"][0] + o["off"][0], v * o["rep"][1] + o["off"][1])
                corners.append((verts[index], n, uv))
            group = groups.setdefault((part, mat), {"lookup": {}, "vertices": [], "indices": []})

            def vertex(c):
                p, n, uv = c
                k = (tuple(round(x, 4) for x in p), tuple(round(x, 2) for x in n), (round(uv[0], 4), round(uv[1], 4)))
                found = group["lookup"].get(k)
                if found is None:
                    found = group["lookup"][k] = len(group["vertices"])
                    group["vertices"].append(c)
                return found

            for a in range(1, len(corners) - 1):
                group["indices"] += [vertex(corners[0]), vertex(corners[a]), vertex(corners[a + 1])]

    # Put each moving part's origin on its hinge line, or at its middle.
    origins = {}
    for part in {p for p, _ in groups}:
        points = [v[0] for (p, _), g in groups.items() if p == part for v in g["vertices"]]
        lo = [min(p[i] for p in points) for i in range(3)]
        hi = [max(p[i] for p in points) for i in range(3)]
        how = hinges.get(part)
        if isinstance(how, tuple):  # A pivot given outright: (point, axis).
            origin, axis = how
        elif how == "front":  # A control surface: hinge along the leading edge.
            span = hi[0] - lo[0]
            left = min((p for p in points if p[0] < lo[0] + span * 0.04), key=lambda p: p[2])
            right = min((p for p in points if p[0] > hi[0] - span * 0.04), key=lambda p: p[2])
            origin = tuple((a + b) / 2 for a, b in zip(left, right))
            axis = sub(right, left)
        elif how == "upright":  # The rudder: hinge up its leading edge.
            low = min((p for p in points if p[1] < lo[1] + (hi[1] - lo[1]) * 0.06), key=lambda p: p[2])
            high = min((p for p in points if p[1] > hi[1] - (hi[1] - lo[1]) * 0.06), key=lambda p: p[2])
            origin = tuple((a + b) / 2 for a, b in zip(low, high))
            axis = sub(high, low)
        elif how == "spin":
            origin, axis = tuple((a + b) / 2 for a, b in zip(lo, hi)), (0, 0, 1)
        else:
            origin, axis = (0, 0, 0), (1, 0, 0)
        length = math.sqrt(sum(x * x for x in axis)) or 1
        origins[part] = (origin, tuple(x / length for x in axis))
    return groups, origins


def write_glb(path, groups, origins, moving):
    steps = {part: json.loads(chain) for chain, part in moving.items()}
    blob = bytearray()
    gltf = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [],
            "materials": [], "accessors": [], "bufferViews": []}

    def add(data, component, kind, count, target, **extra):
        while len(blob) % 4:
            blob.append(0)
        gltf["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), "target": target})
        blob.extend(data)
        gltf["accessors"].append({"bufferView": len(gltf["bufferViews"]) - 1, "componentType": component,
                                  "count": count, "type": kind, **extra})
        return len(gltf["accessors"]) - 1

    for mat in sorted({m for _, m in groups}):
        while len(gltf["materials"]) <= mat:
            gltf["materials"].append({"name": str(len(gltf["materials"]))})
    for part, (origin, axis) in sorted(origins.items()):
        primitives = []
        for (p, mat), g in sorted(groups.items()):
            if p != part:
                continue
            pos = [sub(v[0], origin) for v in g["vertices"]]
            data = b"".join(struct.pack("<3f", *v) for v in pos)
            position = add(data, 5126, "VEC3", len(pos), 34962,
                           min=[min(v[i] for v in pos) for i in range(3)], max=[max(v[i] for v in pos) for i in range(3)])
            normals = b"".join(struct.pack("<3bx", *(int(round(x * 127)) for x in v[1])) for v in g["vertices"])
            normal = add(normals, 5120, "VEC3", len(pos), 34962, normalized=True)
            gltf["bufferViews"][-1]["byteStride"] = 4
            uv = add(b"".join(struct.pack("<2f", *v[2]) for v in g["vertices"]), 5126, "VEC2", len(pos), 34962)
            big = len(pos) > 65535
            index = add(struct.pack(f"<{len(g['indices'])}{'I' if big else 'H'}", *g["indices"]),
                        5125 if big else 5123, "SCALAR", len(g["indices"]), 34963)
            attributes = {"POSITION": position, "NORMAL": normal, "TEXCOORD_0": uv}
            if "light" in g:
                shade = b"".join(struct.pack("<3Bx", *[round(x * 255)] * 3) for x in g["light"])
                attributes["COLOR_0"] = add(shade, 5121, "VEC3", len(pos), 34962, normalized=True)
                gltf["bufferViews"][-1]["byteStride"] = 4
            primitives.append({"attributes": attributes, "indices": index, "material": mat})
        gltf["meshes"].append({"primitives": primitives})
        gltf["scenes"][0]["nodes"].append(len(gltf["nodes"]))
        gltf["nodes"].append({"name": part, "mesh": len(gltf["meshes"]) - 1, "translation": list(origin),
                              "extras": {"axis": [round(x, 4) for x in axis],
                                          **({"anim": steps[part]} if part in steps else {})}})
    while len(blob) % 4:
        blob.append(0)
    gltf["buffers"] = [{"byteLength": len(blob)}]
    gltf["extensionsUsed"] = gltf["extensionsRequired"] = ["KHR_mesh_quantization"]
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(text) + 8 + len(blob)))
        f.write(struct.pack("<I4s", len(text), b"JSON") + text)
        f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)


def lettering(path):
    """Whether a texture is mostly clear: labels and markings laid over a panel."""
    result = subprocess.run(["convert", path, "-format", "%[opaque] %[fx:mean.a]", "info:"], capture_output=True, text=True)
    words = result.stdout.split()
    return len(words) == 2 and words[0].lower() == "false" and float(words[1]) < 0.35


# The Alaska artwork has a black blot on the lettering of each side, painted over
# here with the strokes that run beneath it, and cabin windows of a flat pale
# grey, darkened here to look like glass.
LIVERY = ["-stroke", "none",
          "-fill", "white", "-draw", "rectangle 1511,1788 1566,1854", "-draw", "rectangle 6606,553 6662,621",
          "-fill", "#00385f",
          "-draw", "polygon 1511,1788 1566,1788 1566,1830 1563,1830 1532,1853 1511,1853",
          "-draw", "polygon 6606,553 6650,553 6606,584", "-draw", "polygon 6662,601 6662,621 6652,621"]
for strip in ("8192x130+0+415", "8192x130+0+1645"):
    # (A close match only: the grey stripe that crosses the rows is nearly the pale tone.)
    LIVERY += ["-region", strip, "-fuzz", "4%", "-fill", "#262d38", "-opaque", "#69686e", "-fuzz", "2%", "-fill", "#46505e", "-opaque", "#9c9ea9", "+region"]
# The artwork is of a MAX 9, N926AK. It is relettered as N823AK, a real MAX 8:
# the registrations, the nose gear doors (white on the real aircraft), and the
# small figures at the nose. Sizes and places are in the artwork's own pixels.
FONT = "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf"  # A free Helvetica.
INK = "#00416a"  # One of the artwork's blues, so that it is recoloured with the rest.


def words(text, x, y, size, turn=0):
    return ["-fill", INK, "-font", FONT, "-pointsize", str(size), "-annotate", f"{turn}x{turn}+{x}+{y}", text]


LIVERY += ["-fill", "white", "-draw", "rectangle 2160,292 2545,385", "-draw", "rectangle 5625,1520 6015,1618",
           *words("N823AK", 2174, 373, 90), *words("N823AK", 5642, 1606, 90),
           "-fill", "white", "-draw", "rectangle 632,2452 934,2590",
           *words("ETOPS", 694, 2476, 20), *words("823-MAX8", 690, 2516, 47),
           *words("ETOPS", 934, 2566, 20, 180), *words("823-MAX8", 938, 2526, 47, 180),
           "-fill", "white", "-draw", "rectangle 438,2462 482,2580", *words("MAX8", 474, 2573, 40, 270),
           "-fill", "white", "-draw", "rectangle 576,1165 615,1243", *words("823", 583, 1174, 42, 90)]
# The aft doors are outlined in white, drawn last over the blue (in 4096 pixels).
AFT_DOORS = ["-fill", "none", "-stroke", "#f4f6f8", "-strokewidth", "4",
             "-draw", "roundrectangle 700,149 768,314 13,13", "-draw", "roundrectangle 3320,765 3387,931 13,13",
             "-strokewidth", "2", "-draw", "circle 730,211 737,211", "-draw", "circle 3356,828 3363,828"]
LIVERY_FILE = "max/Models/Liveries-9/ASA.png"
ENGINE_FILE = "max/Models/Liveries-engine/ASA.png"
RETOUCH = {LIVERY_FILE: LIVERY,
           # The ducts and reversers are drawn in primer yellow; seen from outside they are dark metal.
           ENGINE_FILE: ["-fuzz", "3%", "-fill", "#4b4f56", "-opaque", "#c1ce85"]}


def texture_store(limit, replace):
    """Copies each texture used, shrunk to at most `limit` pixels and packed as WebP.

    Returns the file's name and whether it is lettering, which is kept larger so
    that the words can still be read.
    """
    names = {}

    def store(path):
        key = os.path.relpath(path, FG)
        source, size = replace.get(key, (key, limit))
        if source not in names:
            name = re.sub(r"[^A-Za-z0-9]+", "-", os.path.splitext(source)[0]).strip("-") + ".webp"
            target = os.path.join(OUT, "tex", name)
            if not os.path.exists(os.path.join(FG, source)):
                names[source] = (None, False)
            else:
                decal = lettering(os.path.join(FG, source))
                if decal:
                    size = max(size, 2048)
                if decal or not os.path.exists(target):
                    pack = ["-strip", "-define", "webp:alpha-quality=90", "-quality", "86", target]
                    shrink = [os.path.join(FG, source), *RETOUCH.get(source, []), "-resize", f"{size}x{size}>"]
                    if source == LIVERY_FILE:
                        raw = subprocess.run(["convert", *shrink, "-depth", "8", "rgb:-"], capture_output=True, check=True).stdout
                        image = np.frombuffer(raw, np.uint8).reshape(size, size, 3)
                        mesh = []
                        read_ac(os.path.join(FG, "max/Models/737-9.ac"), IDENTITY, (0, 0, 0), mesh)
                        image = tail_paint.recolour(tail_paint.repaint(image, mesh))
                        image = np.frombuffer(subprocess.run(["convert", "-size", f"{size}x{size}", "-depth", "8", "rgb:-", *AFT_DOORS, "-depth", "8", "rgb:-"],
                                                             input=image.tobytes(), capture_output=True, check=True).stdout, np.uint8).reshape(size, size, 3)
                        subprocess.run(["convert", "-size", f"{size}x{size}", "-depth", "8", "rgb:-", "-resize", "2048x2048", "-strip",
                                        "-quality", "86", os.path.join(OUT, "tex", "max-glow.webp")],
                                       input=night_glow.glow(image, mesh).tobytes(), check=True)
                        image = night_glow.shades(image)
                        subprocess.run(["convert", "-size", f"{size}x{size}", "-depth", "8", "rgb:-", *pack], input=image.tobytes(), check=True)
                    elif source == ENGINE_FILE:
                        raw = subprocess.run(["convert", *shrink, "-background", "none", "-depth", "8", "rgba:-"], capture_output=True, check=True).stdout
                        image = np.frombuffer(raw, np.uint8).reshape(size, size, 4).copy()
                        image[..., :3] = tail_paint.recolour(image[..., :3])
                        subprocess.run(["convert", "-size", f"{size}x{size}", "-depth", "8", "rgba:-", *pack], input=image.tobytes(), check=True)
                    else:
                        subprocess.run(["convert", *shrink, *pack], check=True)
                names[source] = (name, decal)
        return names[source]

    return store


# Naming models on the command line converts only those: `python3 tools/convert_models.py max-cockpit`.
ONLY = sys.argv[1:]


def convert(name, sources, parts=(), hinges=None, limit=1024, replace=None, drop=None, tiny=0.0, skip=r"$^", cell=0.0, small=0.0, wanted=(), mesh=None, eye=None, tint=None, remap=None, reshape=None, finish=(), cut=(), keep=None):
    if ONLY and name not in ONLY:
        return
    objects = []
    for path, offset in sources:
        read_xml_model(os.path.join(FG, path), offset, objects, skip, wanted=wanted, mesh=mesh)
    if drop:
        objects = [o for o in objects if not re.search(drop, o["name"])]
    for part, (low, high) in cut:  # Faces wholly inside a box of an object are removed from it.
        for o in objects:
            if o["name"] == part:
                o["surfaces"] = [f for f in o["surfaces"] if not all(all(a <= o["verts"][r[0]][i] <= b for i, (a, b) in enumerate(zip(low, high))) for r in f[2])]
    if tiny:  # Screws and key caps cost far more triangles than they show.
        def size(o):
            return max(max(v[i] for v in o["verts"]) - min(v[i] for v in o["verts"]) for i in range(3))
        objects = [o for o in objects if not (size(o) < tiny and len(o["surfaces"]) > 60) or (keep and keep(o))]
    if small:  # Seen only from a distance: leave out anything little.
        objects = [o for o in objects if max(max(v[i] for v in o["verts"]) - min(v[i] for v in o["verts"]) for i in range(3)) >= small]
    if reshape:
        reshape(objects)
    for o in objects:  # Faces moved to another spot of their texture: {part: (from, to)}.
        for old, new in [remap[o["name"]]] if remap and o["name"] in remap else []:
            for _, _, refs in o["surfaces"]:
                if all(abs(r[1] - old[0]) < 0.002 and abs(r[2] - old[1]) < 0.002 for r in refs):
                    refs[:] = [(r[0], *new) for r in refs]
    materials, moving = {}, {}
    groups, origins = build(objects, parts, hinges or {}, texture_store(limit, replace or {}), materials, moving, finish)
    if cell:
        thin(groups, cell)
    if eye:  # A cockpit: record the soft shade in it, as seen from the pilot's seat.
        clear = {i for key, i in materials.items() if key[3]}
        solid = [g for (part, mat), g in groups.items() if part not in ("disc", "propeller") and mat not in clear]
        for g in solid:
            occlusion.subdivide(g)
        occlusion.bake(list(groups.values()), solid, eye)
    write_glb(os.path.join(OUT, f"{name}.glb"), groups, origins, moving)
    listed = [None] * len(materials)
    for (texture, rgb, opacity, glass, decal, coat), i in materials.items():
        # Some paint is matched by eye to photographs of the real aircraft.
        shade = None if decal or glass else (tint or {}).get(texture, None)
        listed[i] = {"map": texture, "color": [round(a * b, 3) for a, b in zip(rgb, shade)] if shade else rgb, "opacity": opacity, "glass": glass, **({"decal": True} if decal else {})}
        if coat:  # (tint over the artwork or in place of white, metalness, roughness[, seen from outside only])
            paint, metal, rough, *one_side = coat
            listed[i].update(color=list(paint), metal=metal, rough=rough, **({"oneSide": True} if one_side else {}))
    json.dump(listed, open(os.path.join(OUT, f"{name}.json"), "w"), separators=(",", ":"))
    tris = sum(len(g["indices"]) // 3 for g in groups.values())
    print(f"{name}: {tris} triangles, {len(groups)} draws, {os.path.getsize(os.path.join(OUT, name + '.glb')) / 1e6:.1f} MB")


os.makedirs(os.path.join(OUT, "tex"), exist_ok=True)
NOUGHT = (0, 0, 0)

PAINT = {f"c172p/Models/{n}.png": (f"c172p/Models/Liveries/N6575E/{n}.png", 2048) for n in ("fuselage", "tail", "wing", "prop")}
C172_SURFACES = tuple(f"surface-positions/{n}-pos-norm" for n in ("elevator", "left-aileron", "right-aileron", "rudder", "flap")) \
    + ("controls/flight/elevator-trim", "fdm/jsbsim/fcs/steer-pos-deg")
C172_CONTROLS = ("sim/model/c172p/cockpit/yoke-aileron", "sim/model/c172p/cockpit/yoke-elevator",
                 "sim/model/c172p/cockpit/pedals-rudder", "sim/model/c172p/cockpit/flaps-lever",
                 "controls/engines/current-engine/throttle", "controls/engines/current-engine/mixture",
                 "consumables/fuel/tank[0]/indicated-level-gal_us", "consumables/fuel/tank[1]/indicated-level-gal_us",
                 "engines/active-engine/indicated-oil-final-temperature-degf", "engines/active-engine/indicated-oil-pressure-psi",
                 "systems/electrical/amps", "systems/vacuum/suction-inhg", "sim/model/c172p/local-time-seconds")
# The .xml model carries the hinges; the parts inside it that do not move come from the .ac files.
convert("c172", [("c172p/Models/c172p.xml", NOUGHT)], limit=1024, replace=PAINT, skip=r"^(?!.*c172-common)", wanted=C172_SURFACES,
        drop=r"HotSpot|blocker|^Beacon$|BeaconOffX|courtesy|PropellerCowlPlugs|_interior|_blur",
        parts=[("propeller", r"^(Propeller|Spinner)$"), ("disc", r"^Propeller\.Fast")],
        hinges={"propeller": "spin", "disc": "spin"})

# A far lighter copy for the aircraft parked about the airfields.
convert("c172-parked", [("c172p/Models/c172-common.ac", NOUGHT)], limit=1024, replace=PAINT, cell=0.14, small=0.45,
        drop=r"HotSpot|blocker|^Beacon|courtesy|CowlPlug|_interior|_blur|Propeller\.Fast|seat|panel|Yoke|yoke")

# The instruments drawn live by the simulator are left out of the cockpit.
convert("c172-cockpit", [("c172p/Models/c172p.xml", NOUGHT)], replace=PAINT, wanted=C172_SURFACES + C172_CONTROLS,
        skip=r"garmin196|Effects|/(asi|AI|alt|tc|VSI|RPM|hi|vor|mag-compass|oat)/|kr87-adf/ki227|gear/|Human|EGT"
             r"|Immat|Exterior|FE-ELT|Baggages|control-lock|c172sp",
        drop=r"HotSpot|blocker|^Beacon|courtesy|CowlPlug|_blur|^glas$|^glas_|^left(window)|^rightwindow|ice|frost|fog|rain"
             r"|^(Comm|Nav)(Use|Stby)|^indicator\.(Use|Stby)",   # The radio figures are drawn live.
        parts=[("propeller", r"^(Propeller|Spinner)$"), ("disc", r"^Propeller\.Fast")],
        hinges={"propeller": "spin", "disc": "spin"}, tiny=0.012, eye=(-0.23, 0.265, 0.13))

# The Cessna's pictures at full size, its normal and light maps and its extra paints: run after the models,
# which rewrite the material lists they are added to.
if not ONLY or any(n.startswith("c172") for n in ONLY):
    subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "cessna_textures.py")], check=True)

MAX_SURFACES = ("surface-positions/flap-pos-norm",) \
    + tuple(f"sim/multiplay/generic/float[{i}]" for i in (7, 8, 9, 11)) \
    + tuple(f"controls/flight/spoiler-{i}" for i in range(1, 13)) + ("sim/systems/wingflexer/z-m",) \
    + tuple(f"gear/gear[{i}]/position-norm" for i in range(3)) \
    + tuple(f"engines/engine[{i}]/{n}" for i in range(2) for n in ("n1", "reverser-pos-norm"))
# FlightGear keeps one model file for the whole family. The 737-8 and 737-9 meshes
# are the same shape and differ only in how paint is wrapped round the fuselage
# and doors. The one Alaska livery was drawn for the 9's wrapping, so that mesh
# is used: on the 8's, the tail's bands miss their continuation on the body.
# The real aircraft's wings and tailplanes are grey, not white, with bare metal
# leading edges; the intake lips are polished and the windscreen is dark glass.
GREY = ((0.52, 0.55, 0.59), 0.25, 0.38)
MAX_FINISH = [
    (r"^windshield$", ((0.13, 0.16, 0.2), 0.55, 0.04)),
    (r"^n[12]\.opening$", ((0.96, 0.97, 0.98), 0.6, 0.26)),
    (r"^(slat\.[LR]|wing\.chrome)", ((0.74, 0.76, 0.79), 0.85, 0.24)),
    (r"^wing\.[UB]", ((0.66, 0.69, 0.73), 0.2, 0.4)),  # Over pale grey artwork.
    (r"^(spoiler|cover)\.", ((0.66, 0.69, 0.73), 0.2, 0.4)),
    (r"^(flap|aileron|elevators|h-stab)", GREY),
    (r"^nlg\.door", ((1, 1, 1), 0.05, 0.25, True)),  # Or the far door's lettering shows, mirrored.
    (r"^static-ports", ((0.72, 0.74, 0.77), 0.7, 0.3)),  # Little metal plates, not white patches.
]
convert("max", [("max/Models/737-9.xml", NOUGHT)], limit=1024, wanted=MAX_SURFACES, skip=r".",
        replace={"max/Models/737-8.png": ("max/Models/Liveries-9/ASA.png", 4096),
                 "max/Models/737-9.png": ("max/Models/Liveries-9/ASA.png", 4096),
                 "max/Models/737-10.png": ("max/Models/Liveries-9/ASA.png", 4096),
                 "max/Models/CFM-LEAP.png": ("max/Models/Liveries-engine/ASA.png", 2048)},
        drop=r"^lightning|^light\.|^lights\.|HotSpot|^cone|^(hinge|handle|socket)\.", mesh="max/Models/737-9.ac",
        # The wall behind the rudder is dark grey, a black slit once the rudder swings: paint it the fin's blue.
        reshape=shorten, finish=MAX_FINISH,
        remap={"v-stab": ((0.486, 0.054), (0.043, 0.623))})

MAX_CONTROLS = ("systems/hydraulic/elevator-manual", "systems/hydraulic/aileron-manual", "controls/flight/rudder",
                "controls/flight/elevator-trim", "controls/flight/flaps", "controls/flight/speedbrake-norm",
                "controls/engines/engine[0]/throttle", "controls/engines/engine[1]/throttle")
convert("max-cockpit", [("max/Models/Cockpit/cockpit.xml", NOUGHT)], tiny=0.035, wanted=MAX_CONTROLS,
        # (The overhead's lamp switches are named light.*, like the lamps that are left out.)
        drop=r"^screen|HotSpot|light\.(?!landing|rturnoff|taxi|logo|strobe|wing$|wheel$|collision|exit|nosmoking|seatbelts|breaker|panel)|flood",
        # The overhead panel's small switches and knobs are kept, so that its rows are not left bare.
        keep=lambda o: min(v[1] for v in o["verts"]) > 0.44 and (len(o["surfaces"]) <= 300 or o["name"].startswith("light.")), eye=(-0.5, 0.345, 0.02),
        # The two grab handles over the pilots' heads hang in the line of sight, a grey U in the windscreen: not wanted there.
        cut=[("handle", ((-0.5, 0.35, -0.6), (-0.3, 0.5, 0.6)))],
        # The flight deck of the real aircraft is a darker, bluer grey than the model's.
        tint={None: (0.52, 0.56, 0.63), "max-Models-Cockpit-body.webp": (0.72, 0.76, 0.85),
              "max-Models-Cockpit-texture1.webp": (0.78, 0.82, 0.9), "max-Models-Cockpit-shell-tex.webp": (0.85, 0.88, 0.95)})
