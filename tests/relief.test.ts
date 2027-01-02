import { describe, expect, it } from 'vitest';
import { relief } from '../src/terrain/relief';

const at = { lat: 63.07, lon: -151.0 };

describe('relief', () => {
  it('leaves lowland and the sea alone', () => {
    expect(relief(at, 0)).toBe(0);
    expect(relief(at, 800)).toBe(0);
    expect(relief(at, 1300)).toBe(0);
  });
  it('is the same every time and bounded', () => {
    expect(relief(at, 4000)).toBe(relief(at, 4000));
    for (let i = 0; i < 200; i++) {
      const d = relief({ lat: 63 + i * 0.0013, lon: -151 + i * 0.0021 }, 3000);
      expect(Math.abs(d)).toBeLessThanOrEqual(81);
    }
  });
  it('varies from place to place, and by more where the ground is higher', () => {
    const run = (h: number) => Array.from({ length: 100 }, (_, i) => relief({ lat: 63 + i * 0.001, lon: -151 }, h));
    const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
    expect(spread(run(3000))).toBeGreaterThan(10);
    expect(spread(run(1600))).toBeLessThan(spread(run(3000)));
  });
  it('is continuous', () => {
    const a = relief(at, 3000), b = relief({ lat: at.lat + 1e-6, lon: at.lon }, 3000);
    expect(Math.abs(a - b)).toBeLessThan(0.1);
  });
  it('leaves out ridges a coarse mesh could not hold', () => {
    const fine = relief(at, 3500, 0), coarse = relief(at, 3500, 100);
    const finest = Array.from({ length: 50 }, (_, i) => relief({ lat: 63 + i * 0.0004, lon: -151 }, 3500, 0) - relief({ lat: 63 + i * 0.0004, lon: -151 }, 3500, 100));
    expect(finest.some(v => Math.abs(v) > 0.5)).toBe(true);
    expect(Number.isFinite(fine + coarse)).toBe(true);
  });

  describe('with the ground around it', () => {
    /** A ridge running east to west, 3000 m on the crest and falling 1 m in 2 to either side. */
    const ridge = (q: { lat: number; lon: number }) => 3000 - Math.abs(q.lat - 63) * 111320 * 0.5;
    const flat = () => 3000;
    it('leaves lowland alone', () => {
      expect(relief(at, 800, 17, () => 800)).toBe(0);
    });
    it('is repeatable, continuous and bounded', () => {
      const p = { lat: 63.0004, lon: -151 };
      expect(relief(p, ridge(p), 17, ridge)).toBe(relief(p, ridge(p), 17, ridge));
      const a = relief(p, ridge(p), 17, ridge), b = relief({ lat: p.lat + 1e-6, lon: p.lon }, ridge({ lat: p.lat + 1e-6, lon: p.lon }), 17, ridge);
      expect(Math.abs(a - b)).toBeLessThan(0.5);
      for (let i = 0; i < 300; i++) {
        const q = { lat: 62.99 + i * 0.00007, lon: -151 + i * 0.0001 };
        expect(Math.abs(relief(q, ridge(q), 17, ridge))).toBeLessThanOrEqual(120);
      }
    });
    it('sharpens a crest and deepens a gully', () => {
      // Convex: the point is higher than what is round it. Concave: lower.
      const crest = { lat: 63, lon: -151 };
      const hump = (q: { lat: number; lon: number }) => (Math.abs(q.lat - crest.lat) + Math.abs(q.lon - crest.lon) < 1e-9 ? 3000 : 2900);
      const pit = (q: { lat: number; lon: number }) => (Math.abs(q.lat - crest.lat) + Math.abs(q.lon - crest.lon) < 1e-9 ? 3000 : 3100);
      const noise = relief(crest, 3000, 17, flat);
      expect(relief(crest, 3000, 17, hump) - noise).toBeGreaterThan(3);
      expect(relief(crest, 3000, 17, pit) - noise).toBeLessThan(-3);
    });
    it('adds less roughness on flat ground than on a steep face', () => {
      const run = (f: (q: { lat: number; lon: number }) => number) =>
        Array.from({ length: 200 }, (_, i) => { const q = { lat: 63 + i * 0.0003, lon: -151 }; return relief(q, f(q), 17, f); });
      const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
      const steep = (q: { lat: number; lon: number }) => 3000 + (q.lat - 63) * 111320 * 0.9;
      expect(spread(run(flat))).toBeLessThan(spread(run(steep)));
    });

    it('steps the ice on a moderate slope (icefalls) and leaves a flat glacier floor level', () => {
      type P = { lat: number; lon: number };
      const moderate = (q: P) => 3400 + (q.lat - 63) * 111320 * 0.4;
      const eroded = (f: (q: P) => number) => Array.from({ length: 300 }, (_, i) => {
        const q = { lat: 63 + i * 0.0002, lon: -151 };
        return relief(q, f(q), 17, f);
      });
      const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
      expect(spread(eroded(moderate))).toBeGreaterThan(8);
      expect(spread(eroded(() => 3400))).toBeLessThan(spread(eroded(moderate)));
      // Gone on a coarse mesh, which could not hold it.
      const q = { lat: 63.0031, lon: -151 };
      expect(relief(q, moderate(q), 3000, moderate)).toBe(relief(q, moderate(q), 3000));
    });

    describe('whatever the mesh spacing', () => {
      type P = { lat: number; lon: number };
      /** A face rising 1 m for each metre north, with a slow swell so that it is not a plane. */
      const face = (q: P) => 2600 + (q.lat - 63) * 111320 * 1.0 + 40 * Math.sin(q.lon * 9000);
      const sweep = (spacing: number, f: (q: P) => number = face) =>
        Array.from({ length: 600 }, (_, i) => { const q = { lat: 63 + i * 0.00009, lon: -151 + i * 0.00003 }; return relief(q, f(q), spacing, f); });
      it('is bounded on tiles from 17 m to 3 km a step', () => {
        for (const spacing of [17, 40, 60, 400, 3000]) {
          const r = sweep(spacing);
          expect(Math.max(...r.map(Math.abs)), `spacing ${spacing}`).toBeLessThanOrEqual(75);
        }
        // Coarse tiles keep nothing but a little ridge noise: no sawtooth that grows with the grid.
        for (const spacing of [400, 3000]) expect(Math.max(...sweep(spacing).map(Math.abs))).toBeLessThanOrEqual(30);
      });
      it('adds the same height on a steep face at spacing 17 and 40 (the aircraft sees the drawn ground)', () => {
        const a = sweep(17), b = sweep(40);
        // Only the finest ridge layer (6 m tall) is left out at 40 m; everything else is the same function of position.
        for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThanOrEqual(6.5);
        const mean = a.reduce((m, v, i) => m + Math.abs(v - b[i]), 0) / a.length;
        expect(mean).toBeLessThan(3);
      });
      it('has the same erosion terms at every spacing below the fade', () => {
        const q = { lat: 63.0123, lon: -151.0007 };
        const eroded = (sp: number) => relief(q, face(q), sp, face) - relief(q, face(q), sp);
        expect(eroded(17)).toBeCloseTo(eroded(40), 6);
        expect(eroded(3000)).toBe(0);
      });
    });
  });
});
