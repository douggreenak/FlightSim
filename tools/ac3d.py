"""Reads AC3D (.ac) model files: shared by convert_models.py and the livery touch-up."""
import os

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
