import * as THREE from 'three';

/**
 * A strip of pavement along a path, as a row of trapezoids, one to a stretch between two points, each with its own
 * square-on sides. The old way of giving every point one pair of offsets (a perpendicular from the average of its two
 * neighbours) twisted into bow ties where the path bends sharply or the strip is wide (a fillet's flare is up to 24 m
 * each side of a taxiway): black spikes on the runway and the grass beside it. A trapezoid cannot twist; where two meet
 * at a bend, a triangle on each side fills the wedge that opens on the outer side (on the inner side it lies inside the
 * strip, drawn twice at one height, which cannot be seen).
 *
 * `across[i]` is the half width at `points[i]`. `push` stores a vertex and returns its index; the triangles go to `index`.
 * `trim`, if given, may move a corner at either end of the strip (the direction is the way the strip runs inwards from that end):
 * it cuts the square end of a taxiway back to a runway's edge.
 */
export function ribbonTriangles(points: THREE.Vector3[], across: number[], lift: number, push: (v: THREE.Vector3) => number, index: number[],
  trim?: (v: THREE.Vector3, ix: number, iz: number) => void) {
  const last = points.length - 2;
  /** The two ends of the previous stretch at the point where the next begins: its left and right vertex there. */
  let prev: { l: number; r: number; dx: number; dz: number } | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dx0 = b.x - a.x, dz0 = b.z - a.z, len = Math.hypot(dx0, dz0);
    if (len < 1e-4) continue; // The same point twice: nothing to draw, and no direction to go by.
    const dx = dx0 / len, dz = dz0 / len, nx = -dz, nz = dx;
    const wa = across[i], wb = across[i + 1];
    const corner = (p: THREE.Vector3, w: number, side: number, inward: number) => {
      const v = new THREE.Vector3(p.x + nx * w * side, p.y + lift, p.z + nz * w * side);
      if (trim && ((inward > 0 && i === 0) || (inward < 0 && i === last))) trim(v, dx * inward, dz * inward);
      return push(v);
    };
    const la = corner(a, wa, -1, 1), ra = corner(a, wa, 1, 1), lb = corner(b, wb, -1, -1), rb = corner(b, wb, 1, -1);
    index.push(la, ra, lb, lb, ra, rb);
    // The wedge at the bend, when there is one (more than about 2 degrees).
    if (prev && prev.dx * dx + prev.dz * dz < 0.9994) {
      const hub = push(new THREE.Vector3(a.x, a.y + lift, a.z));
      index.push(hub, prev.l, la, hub, ra, prev.r);
    }
    prev = { l: lb, r: rb, dx, dz };
  }
}
