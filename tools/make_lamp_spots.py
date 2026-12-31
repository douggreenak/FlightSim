#!/usr/bin/env python3
"""
Finds the annunciator lenses of the 737 overhead in the converted cockpit model and writes
src/ui/lampSpots.ts: for each lens the centre, the normal pointing into the cockpit, the in-plane
axis along its width, and its width and height, in cockpit metres.

The lenses are the small separate quads of the materials that draw the 'overhead-off-state' picture (the
amber ones) and the blue 'overhead-state-on2' and 'on-test' ones in public/models/max-cockpit.json: each
row ends in 1 for a blue lens. Needs NumPy. Run from the project root:
    python3 tools/make_lamp_spots.py
"""
import json, struct
import numpy as np

PICTURES = {'max-Models-Cockpit-Overhead-overhead-off-state.webp': 0, 'max-Models-Cockpit-Overhead-overhead-state-on2.webp': 1, 'max-Models-Cockpit-Overhead-overhead-state-on-test.webp': None}
glb = open('public/models/max-cockpit.glb', 'rb').read()
materials = json.load(open('public/models/max-cockpit.json'))
# The 'on-test' picture is the lit copy of the amber lenses, so only the off-state and the blue ones are used.
want = {i: PICTURES[m['map']] for i, m in enumerate(materials) if PICTURES.get(m['map']) is not None and not m.get('glass')} | {i: 1 for i, m in enumerate(materials) if m['map'] and m['map'].endswith('overhead-state-on2.webp')}

length = struct.unpack('<I', glb[8:12])[0]
off, j, binc = 12, None, None
while off < length:
    cl, ct = struct.unpack('<II', glb[off:off + 8])
    if ct == 0x4E4F534A: j = json.loads(glb[off + 8:off + 8 + cl])
    elif ct == 0x004E4942: binc = glb[off + 8:off + 8 + cl]
    off += 8 + cl
acc, bv = j['accessors'], j['bufferViews']

def read(ai):
    a = acc[ai]; v = bv[a['bufferView']]
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    dt = {5126: '<f4', 5123: '<u2', 5125: '<u4'}[a['componentType']]
    o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride, isz = v.get('byteStride'), np.dtype(dt).itemsize
    if stride and stride != n * isz:
        raw = np.frombuffer(binc, dtype='u1', count=stride * a['count'], offset=o).reshape(a['count'], stride)[:, :n * isz]
        return np.frombuffer(raw.tobytes(), dtype=dt).reshape(a['count'], n).astype(float)
    return np.frombuffer(binc, dtype=dt, count=a['count'] * n, offset=o).reshape(a['count'], n).astype(float)

rows = []
for n in j['nodes']:
    if 'mesh' not in n: continue
    for pr in j['meshes'][n['mesh']]['primitives']:
        if pr.get('material') not in want: continue
        blue = want[pr['material']]
        P = read(pr['attributes']['POSITION']); tri = read(pr['indices']).astype(int).ravel().reshape(-1, 3)
        parent = list(range(len(P)))
        def find(x):
            while parent[x] != x: parent[x] = parent[parent[x]]; x = parent[x]
            return x
        seen = {}
        for i, p in enumerate(np.round(P, 4)):
            k = tuple(p)
            if k in seen: parent[find(i)] = find(seen[k])
            else: seen[k] = i
        for a, b, c in tri: parent[find(a)] = find(b); parent[find(b)] = find(c)
        comps = {}
        for a, b, c in tri: comps.setdefault(find(a), []).append((a, b, c))
        for ts in comps.values():
            Q = P[sorted({v for t in ts for v in t})]; c = Q.mean(0)
            normal = np.linalg.svd(Q - c)[2][2]
            if normal[1] > 0: normal = -normal      # facing down into the cockpit
            ax = np.cross(normal, [0, 0, 1.0]); ax = ax / np.linalg.norm(ax)
            if ax[0] < 0: ax = -ax
            bx = np.cross(normal, ax)
            rows.append([c[0], c[1], c[2], normal[0], normal[1], normal[2], ax[0], ax[1], ax[2], np.ptp((Q - c) @ ax), np.ptp((Q - c) @ bx), blue])
rows.sort(key=lambda r: (r[11], round(r[2] / 0.02), r[0]))
num = lambda v: f'{v:.4f}'.rstrip('0').rstrip('.').replace('-0', '0') if abs(v) < 5e-5 else f'{v:.4f}'.rstrip('0').rstrip('.')
body = ',\n  '.join('[' + ', '.join(num(v) for v in r) + ']' for r in rows)
open('src/ui/lampSpots.ts', 'w').write(f'''// Written by tools/make_lamp_spots.py from the cockpit model: do not edit by hand.
/** Each annunciator lens of the overhead: centre xyz, normal xyz (into the cockpit), width axis xyz, width, height, in cockpit metres, then 1 if the lens is blue. */
export const LENSES: number[][] = [
  {body},
];
''')
print(len(rows), 'lenses')
