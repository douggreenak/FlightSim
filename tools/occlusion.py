"""Bakes soft shade into a cockpit's vertices: corners, wells and the undersides of
things receive less of the light from all round, which is what gives a flight deck its
depth. Needs numpy.
"""
import numpy as np

VOXEL = 0.012   # Metres.
REACH = 0.3     # How far off something still shades a surface.
RAYS = 40
EDGE = 0.11     # Longer edges are divided, so that shade has somewhere to be recorded,
BROAD = 0.0015  # but only in triangles at least this many square metres.


def subdivide(group, limit=EDGE):
    """Halves the longest edge of any triangle until none is longer than `limit`."""
    vertices, lookup, out = list(group["vertices"]), {}, []

    def middle(a, b):
        key = (min(a, b), max(a, b))
        if key not in lookup:
            (p, n, uv), (q, m, st) = vertices[a], vertices[b]
            normal = tuple((x + y) / 2 for x, y in zip(n, m))
            length = sum(x * x for x in normal) ** 0.5 or 1
            lookup[key] = len(vertices)
            vertices.append((tuple((x + y) / 2 for x, y in zip(p, q)), tuple(x / length for x in normal),
                             ((uv[0] + st[0]) / 2, (uv[1] + st[1]) / 2)))
        return lookup[key]

    stack = [tuple(group["indices"][i:i + 3]) for i in range(0, len(group["indices"]), 3)]
    while stack:
        a, b, c = stack.pop()
        longest, k = max((sum((x - y) ** 2 for x, y in zip(vertices[i][0], vertices[j][0])), k)
                         for k, (i, j) in enumerate(((a, b), (b, c), (c, a))))
        e, f = (tuple(x - y for x, y in zip(vertices[i][0], vertices[a][0])) for i in (b, c))
        twice = sum(x * x for x in (e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0])) ** 0.5
        if longest <= limit * limit or twice < 2 * BROAD:
            out += (a, b, c)
            continue
        a, b, c = ((a, b, c), (b, c, a), (c, a, b))[k]
        m = middle(a, b)
        stack += ((a, m, c), (m, b, c))
    group["vertices"], group["indices"] = vertices, out


def solid_voxels(groups, low, shape):
    """Marks every voxel that a surface passes through."""
    grid = np.zeros(shape, bool)
    for group in groups:
        points = np.array([v[0] for v in group["vertices"]], np.float32)
        corners = points[np.array(group["indices"]).reshape(-1, 3)]
        a, b, c = corners[:, 0], corners[:, 1], corners[:, 2]
        longest = np.maximum.reduce([np.linalg.norm(b - a, axis=1), np.linalg.norm(c - b, axis=1), np.linalg.norm(a - c, axis=1)])
        steps = np.ceil(longest / (VOXEL * 0.7)).astype(int).clip(1)
        for n in np.unique(steps):
            i, j = np.meshgrid(np.arange(n + 1), np.arange(n + 1), indexing="ij")
            keep = i + j <= n
            u, v = (i[keep] / n)[None, :, None], (j[keep] / n)[None, :, None]
            chosen = steps == n
            spread = a[chosen, None] + (b - a)[chosen, None] * u + (c - a)[chosen, None] * v
            cell = ((spread.reshape(-1, 3) - low) / VOXEL).astype(int)
            grid[cell[:, 0], cell[:, 1], cell[:, 2]] = True
    return grid


def bake(shaded, occluders, eye):
    """Gives each group in `shaded` a list of brightnesses, one for each vertex."""
    everything = np.array([v[0] for g in occluders for v in g["vertices"]], np.float32)
    low = everything.min(0) - REACH - VOXEL
    shape = tuple(((everything.max(0) + REACH + VOXEL - low) / VOXEL).astype(int) + 2)
    grid = solid_voxels(occluders, low, shape)

    # Directions spread over a hemisphere, more of them near the pole, as light falls.
    k = np.arange(RAYS) + 0.5
    radius, turn = np.sqrt(k / RAYS), k * np.pi * (3 - 5 ** 0.5)
    hemisphere = np.stack([radius * np.cos(turn), radius * np.sin(turn), np.sqrt(1 - radius ** 2)], 1).astype(np.float32)

    for group in shaded:
        points = np.array([v[0] for v in group["vertices"]], np.float32)
        normals = np.array([v[1] for v in group["vertices"]], np.float32)
        normals /= np.linalg.norm(normals, axis=1, keepdims=True).clip(1e-6)
        # Surfaces are drawn from both sides; shade the side the pilot can see.
        normals[((np.array(eye, np.float32) - points) * normals).sum(1) < 0] *= -1
        light = np.zeros(len(points), np.float32)
        for start in range(0, len(points), 20000):
            p, n = points[start:start + 20000], normals[start:start + 20000]
            side = np.cross(n, np.where(np.abs(n[:, :1]) < 0.9, [1.0, 0, 0], [0, 1.0, 0])).astype(np.float32)
            side /= np.linalg.norm(side, axis=1, keepdims=True)
            other = np.cross(n, side)
            ways = (side[:, None] * hemisphere[None, :, :1] + other[:, None] * hemisphere[None, :, 1:2]
                    + n[:, None] * hemisphere[None, :, 2:])
            origin = p[:, None] + n[:, None] * (VOXEL * 1.8)
            blocked = np.zeros(ways.shape[:2], np.float32)
            d = VOXEL
            while d < REACH:
                cell = ((origin + ways * d - low) / VOXEL).astype(np.int32).clip(0, np.array(shape) - 1)
                hit = grid[cell[..., 0], cell[..., 1], cell[..., 2]] & (blocked == 0)
                blocked[hit] = 1 - 0.6 * d / REACH
                d += max(VOXEL, d * 0.18)
            light[start:start + 20000] = 1 - blocked.mean(1)
        group["light"] = (0.25 + 0.75 * light.clip(0, 1) ** 1.15).tolist()
