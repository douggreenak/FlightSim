import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ribbonTriangles } from '../src/terrain/ribbon';

/** Runs the ribbon on a path and returns its vertices and triangles. */
function build(path: [number, number][], across: number[]) {
  const vertices: THREE.Vector3[] = [], index: number[] = [];
  ribbonTriangles(path.map(([x, z]) => new THREE.Vector3(x, 1, z)), across, 0.05, v => vertices.push(v) - 1, index);
  return { vertices, index };
}

/** Signed area of a triangle seen from above (x, z). */
const signed = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2;

/** Whether a point lies inside a triangle, seen from above. */
const inside = (p: [number, number], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
  const q = new THREE.Vector3(p[0], 0, p[1]);
  const s = [signed(a, b, q), signed(b, c, q), signed(c, a, q)];
  return s.every(v => v >= -1e-9) || s.every(v => v <= 1e-9);
};

describe('ribbonTriangles', () => {
  it('covers a straight strip with two triangles a stretch', () => {
    const { vertices, index } = build([[0, 0], [10, 0], [20, 0]], [8, 8, 8]);
    expect(index.length).toBe(12);
    let area = 0;
    for (let i = 0; i < index.length; i += 3) area += Math.abs(signed(vertices[index[i]], vertices[index[i + 1]], vertices[index[i + 2]]));
    expect(area).toBeCloseTo(20 * 16);
  });

  it('keeps every quad untwisted where a wide strip turns sharply (each stretch has its own square-on sides)', () => {
    // A strip 24 m each side turning through 90 degrees in 5 m: the old shared offsets twisted into a bow tie here.
    const { vertices, index } = build([[0, 0], [30, 0], [35, 0], [35, 30]], [24, 24, 24, 24]);
    // The quads start at 0, 6 and 12 (no wedge between the first two, which are in line): both triangles of each face the same way.
    for (const k of [0, 6, 12]) {
      const t = (j: number) => signed(vertices[index[k + j]], vertices[index[k + j + 1]], vertices[index[k + j + 2]]);
      expect(Math.sign(t(0))).toBe(Math.sign(t(3)));
      expect(Math.abs(t(0))).toBeGreaterThan(1);
    }
    // No vertex lies further from the path than the strip's half width.
    const path = [[0, 0], [30, 0], [35, 0], [35, 30]];
    const reach = (v: THREE.Vector3) => {
      let best = Infinity;
      for (let i = 0; i + 1 < path.length; i++) {
        const [ax, az] = path[i], [bx, bz] = path[i + 1], dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
        const t = len2 ? Math.max(0, Math.min(1, ((v.x - ax) * dx + (v.z - az) * dz) / len2)) : 0;
        best = Math.min(best, Math.hypot(v.x - (ax + dx * t), v.z - (az + dz * t)));
      }
      return best;
    };
    for (const v of vertices) expect(reach(v)).toBeLessThanOrEqual(24 + 1e-6);
  });

  it('closes the wedge on the outside of a bend', () => {
    // East then north: the outer side of the bend is the east and south side of the corner.
    const { vertices, index } = build([[0, 0], [20, 0], [20, -20]], [4, 4, 4]);
    const corner: [number, number] = [22, 1.5]; // In the bevel that joins the two outer edges.
    let covered = false;
    for (let i = 0; i < index.length; i += 3) if (inside(corner, vertices[index[i]], vertices[index[i + 1]], vertices[index[i + 2]])) covered = true;
    expect(covered).toBe(true);
  });

  it('ignores a repeated point', () => {
    const { index } = build([[0, 0], [10, 0], [10, 0], [20, 0]], [3, 3, 3, 3]);
    expect(index.length).toBe(12);
  });

  it('follows a flare: wider at the tip than at the start', () => {
    const { vertices } = build([[0, 0], [10, 0]], [8, 32]);
    expect(Math.abs(vertices[0].z - vertices[1].z)).toBeCloseTo(16);
    expect(Math.abs(vertices[2].z - vertices[3].z)).toBeCloseTo(64);
  });
});

describe('ribbonTriangles trim', () => {
  it('lets the square end of a strip be cut back along it (a taxiway ending on a runway edge)', () => {
    // A strip 20 m wide running east to x = 40; the "runway" edge is the line x + z = 40 (so the end is oblique).
    const vertices: THREE.Vector3[] = [], index: number[] = [];
    const trim = (v: THREE.Vector3, ix: number, iz: number) => {
      // Corners past the line are moved back along the strip (inwards: -x) to it.
      const over = v.x + v.z - 40;
      if (over > 0 && ix !== 0) v.x += ix * over / Math.abs(ix);
      void iz;
    };
    ribbonTriangles([new THREE.Vector3(0, 0, 0), new THREE.Vector3(40, 0, 0)], [10, 10], 0, v => vertices.push(v) - 1, index, trim);
    const xs = vertices.map(v => [v.x, v.z]);
    // Corner at z = +10 was at x = 40, past the line (50 > 40): pulled in to x = 30. The other corner (z = -10) is short of it.
    expect(xs.some(([x, z]) => Math.abs(x - 30) < 1e-9 && Math.abs(z - 10) < 1e-9)).toBe(true);
    expect(xs.some(([x, z]) => Math.abs(x - 40) < 1e-9 && Math.abs(z + 10) < 1e-9)).toBe(true);
  });
});

describe('nightFactor', () => {
  it('is a smooth ramp from 0 at the bright end to 1 at the dark end', async () => {
    const { nightFactor } = await import('../src/terrain/lamps');
    expect(nightFactor(1, 0.75, 0.5)).toBe(0);
    expect(nightFactor(0.75, 0.75, 0.5)).toBe(0);
    expect(nightFactor(0.5, 0.75, 0.5)).toBe(1);
    expect(nightFactor(0, 0.75, 0.5)).toBe(1);
    expect(nightFactor(0.625, 0.75, 0.5)).toBeCloseTo(0.5, 6);
  });
});

describe('lampGlow', () => {
  it('keeps the apron lamps out by day and brings them up as it darkens', async () => {
    const { lampGlow } = await import('../src/terrain/airfield');
    expect(lampGlow(1)).toBe(0);
    expect(lampGlow(0.6)).toBe(0);
    expect(lampGlow(0.58)).toBe(0);
    expect(lampGlow(0.45)).toBeGreaterThan(0);
    expect(lampGlow(0.45)).toBeLessThan(0.5);
    expect(lampGlow(0.3)).toBe(1);
    expect(lampGlow(0)).toBe(1);
    // Rising steadily as the light falls.
    let last = -1;
    for (let b = 0.6; b >= 0.25; b -= 0.05) {
      expect(lampGlow(b)).toBeGreaterThanOrEqual(last);
      last = lampGlow(b);
    }
  });
});

describe('pavement rise', () => {
  it('leaves the pavement at the ground near the eye and lifts it with distance, to a limit', async () => {
    const { riseAt, RISE } = await import('../src/terrain/pavement');
    expect(riseAt(0)).toBe(0);
    expect(riseAt(RISE.from)).toBe(0);
    expect(riseAt(200)).toBeCloseTo((200 - RISE.from) * RISE.per);
    expect(riseAt(200)).toBeGreaterThan(riseAt(100));
    expect(riseAt(1e6)).toBe(RISE.most);
    // Under the aircraft's wheels and a taxiing view (within 50 m) nothing is lifted, at 150 m a fifth of a metre, and never more than half a metre
    // (the runways, aircraft and vehicles do not rise: that is the most a step against them may be).
    expect(riseAt(150)).toBeLessThanOrEqual(0.2 + 1e-9);
    expect(RISE.most).toBeLessThanOrEqual(0.5);
  });
});
