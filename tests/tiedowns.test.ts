import { describe, expect, it } from 'vitest';
import { area, nearPath, taken, unit } from '../src/terrain/tiedowns';

describe('tie-downs', () => {
  it('hashes the same way every time, within 0 and 1', () => {
    expect(unit(3, 4, 5)).toBe(unit(3, 4, 5));
    for (let i = 0; i < 200; i++) expect(unit(i, 7)).toBeGreaterThanOrEqual(0), expect(unit(i, 7)).toBeLessThan(1);
  });

  it('takes about the asked share of the places, and fewer for a smaller share', () => {
    const count = (fill: number) => {
      let n = 0, all = 0;
      for (let g = 0; g < 60; g++) for (let r = 0; r < 8; r++) for (let c = 0; c < 24; c++, all++) if (taken(g, r, c, fill)) n++;
      return n / all;
    };
    expect(count(0.2)).toBeGreaterThan(0.14);
    expect(count(0.2)).toBeLessThan(0.27);
    expect(count(0.1)).toBeLessThan(count(0.2));
  });

  it('parks in runs along a row, not scattered', () => {
    let pairs = 0, lone = 0;
    for (let g = 0; g < 60; g++) for (let r = 0; r < 8; r++) for (let c = 1; c < 23; c++) {
      if (!taken(g, r, c, 0.2)) continue;
      if (taken(g, r, c - 1, 0.2) || taken(g, r, c + 1, 0.2)) pairs++; else lone++;
    }
    expect(pairs).toBeGreaterThan(lone * 2);
  });

  it('measures distance to a path and the area of an outline', () => {
    expect(nearPath([[0, 0], [100, 0]], 50, 10, 12)).toBe(true);
    expect(nearPath([[0, 0], [100, 0]], 50, 30, 12)).toBe(false);
    expect(nearPath([[0, 0], [100, 0]], 130, 0, 12)).toBe(false);
    expect(area([[0, 0], [10, 0], [10, 20], [0, 20]])).toBe(200);
  });
});
