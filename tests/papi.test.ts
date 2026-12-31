import { describe, expect, it } from 'vitest';
import { papiReds, snowCover } from '../src/terrain/airport';

describe('PAPI', () => {
  it('shows two red and two white on the three degree path', () => expect(papiReds(3)).toBe(2));
  it('shows more red when low and more white when high', () => {
    expect([2.2, 2.7, 3.3, 3.8].map(papiReds)).toEqual([4, 3, 1, 0]);
  });
});

describe('snow on a runway', () => {
  it('is thinnest in the cleared middle and deepest at the edges', () => {
    for (const n of [0.2, 0.5, 0.8]) {
      expect(snowCover(0, n)).toBeLessThan(snowCover(0.55, n));
      expect(snowCover(0.55, n)).toBeLessThan(snowCover(1, n));
    }
  });
  it('stays between nothing and complete cover, and is the same either side of the centreline', () => {
    for (let a = -1.2; a <= 1.2; a += 0.1) for (const n of [0, 0.5, 1]) {
      const v = snowCover(a, n);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1.0001);
      expect(snowCover(-a, n)).toBeCloseTo(v);
    }
  });
});
