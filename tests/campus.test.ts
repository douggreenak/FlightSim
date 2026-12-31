import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { extrude, heightOf, nearCampus, type CampusBuilding } from '../src/terrain/campus';

const hall = (levels = 0, name = 'Hall', kind = 'university'): CampusBuilding => ({ name, kind, levels, ring: [64.85, -147.85, 64.85, -147.849, 64.851, -147.849, 64.851, -147.85] });

describe('campus', () => {
  // An L shape, 20 m by 20 m with a 10 m notch, written both ways round.
  const ell: [number, number][] = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]];
  for (const [name, points] of [['one way', ell], ['the other', [...ell].reverse()]] as const) {
    it(`faces its walls outwards, outline written ${name}`, () => {
      const g = extrude(points, points.map(() => 0), 8);
      expect(g.walls).toBe(points.length * 6);
      for (let t = 0; t < g.walls; t += 3) {
        const p = [0, 1, 2].map(k => new THREE.Vector3().fromArray(g.position, g.index[t + k] * 3));
        const n = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0])).normalize();
        const stated = new THREE.Vector3().fromArray(g.normal, g.index[t] * 3);
        expect(n.dot(stated)).toBeGreaterThan(0.99); // Winding agrees with the stated normal.
        // Pointing away from a point inside the arm of the L.
        expect(n.dot(p[0].clone().sub(new THREE.Vector3(5, 4, 5)))).toBeGreaterThan(-1e-9);
      }
    });
    it(`roofs the whole L facing up, outline written ${name}`, () => {
      const g = extrude(points, points.map(() => 0), 8);
      let area = 0;
      for (let t = g.walls; t < g.index.length; t += 3) {
        const p = [0, 1, 2].map(k => new THREE.Vector3().fromArray(g.position, g.index[t + k] * 3));
        const n = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0]));
        expect(n.y).toBeGreaterThan(0);
        area += n.y / 2;
      }
      expect(area).toBeCloseTo(300);
    });
  }
  it('measures its floors', () => {
    expect(heightOf(hall(4))).toBe(15);
    expect(heightOf(hall(0, 'University of Alaska Museum of the North'))).toBeGreaterThan(15);
    expect(heightOf(hall(0, 'X', 'dormitory'))).toBeGreaterThan(heightOf(hall(0, 'X', 'yes')));
  });
  it('knows where the plain box of a building stood', () => {
    expect(nearCampus([hall()], 64.8505, -147.8495)).toBe(true);
    expect(nearCampus([hall()], 64.86, -147.8495)).toBe(false);
  });
});
