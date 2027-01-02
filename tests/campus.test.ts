import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import campus from '../public/data/campus.json';
import park from '../public/data/campus-park.json';
import { areaOf, densify, edgeDistance, extrude, lawnGrid, facadeOf, frameOf, heightOf, insideOutline, roofTone, nearCampus, paintOf, roofFaces, roofLandmark, roofLifts, roofPlan, tagColour, type CampusBuilding } from '../src/terrain/campus';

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

  describe('roofs', () => {
    const block: [number, number][] = [[0, 0], [40, 0], [40, 16], [0, 16]];
    const ell: [number, number][] = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];
    it('measures an outline', () => {
      expect(areaOf(block)).toBeCloseTo(640);
      const f = frameOf(block);
      expect(f.u1 - f.u0).toBeCloseTo(40);
      expect(f.v1 - f.v0).toBeCloseTo(16);
    });
    it('puts a hip on a dormitory block, a gable on the arena and peaks on the museum, and leaves an L flat', () => {
      expect(roofPlan({ name: 'Walsh Hall', kind: 'dormitory' }, block).kind).toBe('hip');
      expect(roofPlan({ name: 'Patty Ice Arena', kind: 'yes' }, block).kind).toBe('gable');
      expect(roofPlan({ name: 'University of Alaska Museum of the North', kind: 'yes' }, block).kind).toBe('peaks');
      expect(roofPlan({ name: 'Walsh Hall', kind: 'dormitory' }, ell).kind).toBe('flat');
      expect(roofPlan({ name: 'Elvey', kind: 'university' }, block).kind).toBe('flat');
      expect(roofPlan({ name: 'Walsh Hall', kind: 'dormitory' }, [[0, 0], [5, 0], [5, 5], [0, 5]]).kind).toBe('flat');
    });
    for (const kind of ['gable', 'hip', 'peaks'] as const) {
      it(`${kind} faces point outwards and up, and its triangles agree with the stated normals`, () => {
        const g = roofFaces({ kind, rise: 4 }, block, 10, 100);
        expect(g.index.length).toBeGreaterThan(0);
        for (let t = 0; t < g.index.length; t += 3) {
          const p = [0, 1, 2].map(k => new THREE.Vector3().fromArray(g.position, (g.index[t + k] - 100) * 3));
          const n = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0])).normalize();
          const stated = new THREE.Vector3().fromArray(g.normal, (g.index[t] - 100) * 3);
          expect(n.dot(stated)).toBeGreaterThan(0.99);
          // Every face looks at least a little upwards or sideways away from the middle of the building, never down.
          expect(stated.y).toBeGreaterThan(-1e-9);
          for (const q of p) expect(q.y).toBeGreaterThanOrEqual(10 - 1e-9);
        }
      });
    }
    it('keeps a gable no higher than its rise', () => {
      const g = roofFaces({ kind: 'gable', rise: 3 }, block, 10, 0);
      let top = 0;
      for (let k = 1; k < g.position.length; k += 3) top = Math.max(top, g.position[k]);
      expect(top).toBeCloseTo(13);
    });
  });
});

describe('campus landmarks', () => {
  it('put a lift tower, mast and dome on the Geophysical Institute, and nothing on other buildings', () => {
    const top = roofLandmark('Elvey Building');
    expect(top.length).toBeGreaterThanOrEqual(5);
    // The mast is the tallest thing: it rises well above the roof.
    expect(Math.max(...top.map(([, y, , , h]) => y + h / 2))).toBeGreaterThan(15);
    expect(roofLandmark('Rasmuson Library')).toEqual([]);
  });
  it('knows the Institute as seven floors in the data', () => {
    const elvey = (campus as { name: string; levels: number }[]).find(b => b.name === 'Elvey Building')!;
    expect(elvey.levels).toBe(7);
  });
});

describe('campus facades, colours and roof lifts', () => {
  const rect = (w: number, d: number): [number, number][] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  it('reads mapped colours, names and short hex', () => {
    expect(tagColour('#AABBCC')).toBe('#aabbcc');
    expect(tagColour('#abc')).toBe('#aabbcc');
    expect(tagColour('Brick')).toBe('#94604f');
    expect(tagColour('no such')).toBeNull();
    expect(tagColour(undefined)).toBeNull();
    expect(paintOf({ name: 'X Hall', kind: 'university', levels: 0, ring: [], colour: '#112233' })).toBe('#112233');
  });
  it('gives science blocks glass and dormitories brick, and the same building the same face', () => {
    expect(['curtain', 'ribbon']).toContain(facadeOf({ name: 'Elvey Building', kind: 'university' }));
    expect(['slits', 'punched']).toContain(facadeOf({ name: 'Moore Hall', kind: 'dormitory' }));
    expect(facadeOf({ name: 'Bunnell Building', kind: 'university' })).toBe(facadeOf({ name: 'Bunnell Building', kind: 'university' }));
    const seen = new Set(['A', 'Bb', 'Ccc', 'Dddd', 'Eeeee', 'Ffffff', 'G1', 'H22'].map(name => facadeOf({ name, kind: 'yes' })));
    expect(seen.size).toBeGreaterThan(1);
  });
  it('puts lift heads and plant on big roofs, inside the outline, and none on small ones', () => {
    expect(roofLifts({ name: 'Shed', levels: 1 }, rect(10, 10))).toEqual([]);
    const points = rect(60, 35);
    const lifts = roofLifts({ name: 'Rasmuson Library', levels: 4 }, points);
    expect(lifts.length).toBeGreaterThanOrEqual(2);
    for (const [x, , z, w, h, d] of lifts) {
      expect(Math.abs(x) + w / 2).toBeLessThan(31);
      expect(Math.abs(z) + d / 2).toBeLessThan(18.5);
      expect(h).toBeGreaterThan(1);
    }
    expect(roofLifts({ name: 'Rasmuson Library', levels: 4 }, points)).toEqual(lifts);
  });
  it('tests a point against an outline', () => {
    expect(insideOutline(rect(10, 10), 1, 1)).toBe(true);
    expect(insideOutline(rect(10, 10), 6, 0)).toBe(false);
  });
});

describe('campus landmarks: the Patty Center and Troth Yeddha\' Park', () => {
  const at = (name: string) => campus.find(b => b.name === name)! as CampusBuilding;
  const outlineOf = (b: CampusBuilding) => {
    const lat0 = b.ring[0], lon0 = b.ring[1], k = 111320 * Math.cos((lat0 * Math.PI) / 180);
    return Array.from({ length: b.ring.length / 2 }, (_, i) => [(b.ring[i * 2 + 1] - lon0) * k, -(b.ring[i * 2] - lat0) * 111320] as [number, number]);
  };
  it('roofs the Patty Center with a low gable, and the Museum still has its peaks', () => {
    const patty = roofPlan(at('Patty Center'), outlineOf(at('Patty Center')));
    expect(patty.kind).toBe('gable');
    if (patty.kind !== 'flat') { expect(patty.rise).toBeGreaterThan(2); expect(patty.rise).toBeLessThanOrEqual(4.5); }
    expect(roofPlan(at('University of Alaska Museum of the North'), outlineOf(at('University of Alaska Museum of the North'))).kind).toBe('peaks');
  });
  it('ships the park: one small outline and paths that lie near it', () => {
    expect(park.parks.length).toBe(1);
    const p = park.parks[0];
    expect(p.name).toContain('Troth Yeddha');
    expect(p.ring.length).toBeGreaterThanOrEqual(12);
    expect(p.paths.length).toBeGreaterThan(5);
    expect(JSON.stringify(park).length).toBeLessThan(8000);
    for (const path of p.paths) { expect(path.line.length % 2).toBe(0); expect(path.w).toBeGreaterThan(0.5); }
  });
  it('lays a lawn that is 0 on the edge and 1 well inside, with every triangle facing up', () => {
    const square: [number, number][] = [[0, 0], [60, 0], [60, 60], [0, 60]];
    const g = lawnGrid(square, 6, 10);
    expect(Math.max(...g.alpha)).toBe(1);
    expect(g.alpha.every((a, i) => (g.x[i] > 0 && g.x[i] < 60 && g.z[i] > 0 && g.z[i] < 60) || a === 0)).toBe(true);
    for (let t = 0; t < g.index.length; t += 3) {
      const [a, b, c] = [g.index[t], g.index[t + 1], g.index[t + 2]];
      // The y of the triangle's normal, (b - a) x (c - a), is positive when it faces up.
      const cross = (g.z[b] - g.z[a]) * (g.x[c] - g.x[a]) - (g.x[b] - g.x[a]) * (g.z[c] - g.z[a]);
      expect(cross).toBeGreaterThan(0);
    }
    expect(lawnGrid([[0, 0], [1, 1]]).index.length).toBe(0);
  });
  it('measures the distance to an outline and spaces a path no wider than asked', () => {
    const square: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    expect(edgeDistance(square, 5, 5)).toBeCloseTo(5);
    expect(edgeDistance(square, 13, 5)).toBeCloseTo(3);
    const d = densify([[0, 0], [23, 0], [23, 7]], 5);
    expect(d[0]).toEqual([0, 0]);
    expect(d[d.length - 1]).toEqual([23, 7]);
    for (let i = 1; i < d.length; i++) expect(Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1])).toBeLessThanOrEqual(5.0001);
  });
});

describe('campus roof tones', () => {
  it('varies from building to building, the same every time, and reddens dormitories', () => {
    const tones = new Set(campus.map(b => roofTone(b as CampusBuilding)));
    expect(tones.size).toBeGreaterThanOrEqual(5);
    expect(roofTone({ name: 'Hall', kind: 'university' })).toBe(roofTone({ name: 'Hall', kind: 'university' }));
    expect(roofTone({ name: 'Any', kind: 'dormitory' })).toBe('#e2b9a8');
    expect(roofTone({ name: 'University of Alaska Museum of the North', kind: 'yes' })).toBe('#ffffff');
  });
});
