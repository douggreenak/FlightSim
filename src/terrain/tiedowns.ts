/**
 * Which tie-down places of an apron have an aircraft on them. A real GA ramp is mostly empty: a fifth of the places are
 * used, in runs along a row rather than scattered, and the same field always looks the same, whatever order it is built in.
 */

/** A number from 0 up to but not including 1, fixed by the integers given. */
export function unit(...n: number[]): number {
  let h = 2166136261;
  for (const v of n) {
    h = Math.imul(h ^ (v | 0), 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822519);
    h ^= h >>> 13;
  }
  return ((h >>> 0) % 1000003) / 1000003;
}

/** Places in a run. */
export const RUN = 4;

/**
 * Whether place `col` of row `row` on apron `group` is taken. About `fill` of the places are, as runs of up to RUN neighbours
 * along a row; half of the rows are used at all and the others left bare.
 */
export function taken(group: number, row: number, col: number, fill: number): boolean {
  if (unit(group, row, 1) >= 0.5) return false;
  const run = Math.floor(col / RUN);
  // Half the rows, then a share of the runs and 85% of each run's places: `fill` overall.
  if (unit(group, row, run, 2) >= Math.min(1, fill / 0.5 / 0.85)) return false;
  return unit(group, row, col, 3) < 0.85;
}

/** Whether a point lies no farther than `reach` metres from a path of [x, z] points (metres). */
export function nearPath(path: readonly (readonly [number, number])[], x: number, z: number, reach: number): boolean {
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1], dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
    const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < reach) return true;
  }
  return false;
}

/** The area of an outline of [x, z] points, square metres. */
export function area(ring: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i], [nx, nz] = ring[(i + 1) % ring.length];
    sum += x * nz - nx * z;
  }
  return Math.abs(sum) / 2;
}
