/** One parked car: where (metres east and south of the scene's origin) and which way it points, as atan2(z, x). */
export interface Slot { x: number; z: number; angle: number }

/** Whether a point lies inside a ring of [x, z] corners. */
export function inside(ring: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) odd = !odd;
  }
  return odd;
}

const CAR_LENGTH = 5.0, CAR_WIDTH = 2.6, AISLE = 7;
/** Two rows of cars nose to nose across an aisle. */
const MODULE = CAR_LENGTH * 2 + AISLE;

/**
 * Where cars stand in a parking lot: bays across the lot's long side, in double rows with an aisle between,
 * about `fill` of them taken. The same lot always fills the same way. Cars at the edge have to fit wholly inside.
 */
export function parkedCars(ring: readonly (readonly [number, number])[], fill: number, limit = 250): Slot[] {
  if (ring.length < 3) return [];
  // The lot's grain: its longest edge.
  let long = 0, angle = 0;
  ring.forEach(([x, z], i) => {
    const [nx, nz] = ring[(i + 1) % ring.length], length = Math.hypot(nx - x, nz - z);
    if (length > long) { long = length; angle = Math.atan2(nz - z, nx - x); }
  });
  const c = Math.cos(angle), s = Math.sin(angle);
  // Along the grain u, across it v.
  const rotated = ring.map(([x, z]) => [x * c + z * s, -x * s + z * c] as [number, number]);
  const u0 = Math.min(...rotated.map(p => p[0])), u1 = Math.max(...rotated.map(p => p[0]));
  const v0 = Math.min(...rotated.map(p => p[1])), v1 = Math.max(...rotated.map(p => p[1]));
  // A random run fixed by the lot's shape.
  let seed = Math.abs(Math.floor(ring[0][0] * 7 + ring[0][1] * 13 + ring.length * 101)) % 2147483646 + 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows: number[] = [];
  const depth = v1 - v0;
  if (depth < CAR_LENGTH + 1) return [];
  if (depth < MODULE - 2) rows.push((v0 + v1) / 2);
  else for (let m = v0 + 0.5; m + MODULE <= v1 + 1.5; m += MODULE) rows.push(m + CAR_LENGTH / 2, m + CAR_LENGTH + AISLE + CAR_LENGTH / 2);
  const out: Slot[] = [];
  const h = CAR_LENGTH / 2 - 0.3, w = CAR_WIDTH / 2 - 0.2;
  for (const v of rows) {
    for (let u = u0 + CAR_WIDTH / 2 + 0.3; u <= u1 - CAR_WIDTH / 2; u += CAR_WIDTH + 0.35) {
      const take = random() < fill, flip = random() < 0.5, jitter = (random() - 0.5) * 0.05;
      if (!take) continue;
      // All four corners and the middle must lie within the lot.
      const corners = [[0, 0], [-w, -h], [w, -h], [-w, h], [w, h]].every(([du, dv]) => {
        const pu = u + du, pv = v + dv;
        return inside(ring, pu * c - pv * s, pu * s + pv * c);
      });
      if (!corners) continue;
      // The car points across the grain, either way.
      out.push({ x: u * c - v * s, z: u * s + v * c, angle: angle + Math.PI / 2 + (flip ? Math.PI : 0) + jitter });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
