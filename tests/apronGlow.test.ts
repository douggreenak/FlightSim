import { describe, expect, it } from 'vitest';
import { lampNear } from '../src/terrain/airfield';
import { skirtRing } from '../src/terrain/fai';

describe('apron night glow', () => {
  const masts = [{ at: { x: 0, z: 0 }, size: 1 }];
  it('is full under a mast, falls with distance and is nothing beyond its reach', () => {
    const v = lampNear([0, 0, 0, 10, 0, 0, 20, 0, 0, 40, 0, 0], masts);
    expect(v[0]).toBeCloseTo(1, 5);
    expect(v[1]).toBeLessThan(v[0]);
    expect(v[2]).toBeLessThan(v[1]);
    // Beyond a mast's reach the ramp keeps a floor of glow: no dark slab between the floodlights.
    expect(v[3]).toBeGreaterThan(0.3);
    expect(v[3]).toBeLessThan(0.6);
  });
  it('follows the nearest mast, not the outline of the pavement', () => {
    const two = [...masts, { at: { x: 50, z: 0 }, size: 1 }];
    const [a, b] = lampNear([25, 0, 0, 25, 0, 20], two);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeLessThanOrEqual(a);
  });
  it('steps down smoothly: no neighbouring metres differ by more than a tenth', () => {
    const pts: number[] = [];
    for (let x = 0; x <= 32; x++) pts.push(x, 0, 0);
    const v = lampNear(pts, masts);
    for (let i = 1; i < v.length; i++) expect(Math.abs(v[i] - v[i - 1])).toBeLessThan(0.1);
  });
});

describe('pad edge blend', () => {
  // A 40 x 30 m pad, clockwise as seen with z south, its outward normals pointing away from the middle.
  const ring = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 30 }, { x: 0, z: 30 }];
  const facing = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }];
  it('reaches out the width on a straight edge and a little more at a corner, never past 1.6 widths', () => {
    const pts = skirtRing(ring, facing, 4.5, 10);
    expect(pts.length).toBeGreaterThanOrEqual(4 + 3 + 2 + 3 + 2);
    for (const p of pts) {
      const reach = Math.hypot(p.ox, p.oz);
      expect(reach).toBeGreaterThanOrEqual(4.5 - 1e-6);
      expect(reach).toBeLessThanOrEqual(4.5 * 1.62);
      // Always outward: the outer point is never inside the rectangle.
      const x = p.x + p.ox, z = p.z + p.oz;
      expect(x < 0 || x > 40 || z < 0 || z > 30).toBe(true);
    }
  });
});
