import { describe, expect, it } from 'vitest';
import water from '../public/data/water.json';
import { moorings } from '../src/terrain/airfield';

describe('floatplane moorings', () => {
  // A square pond about 200 m across.
  const square = [64.8, -147.8, 64.8018, -147.8, 64.8018, -147.7958, 64.8, -147.7958];
  it('sits them just off the shore, inside the pond', () => {
    const found = moorings(square);
    expect(found.length).toBeGreaterThan(20);
    for (const m of found) {
      expect(m.lat).toBeGreaterThan(64.8);
      expect(m.lat).toBeLessThan(64.8018);
      expect(m.lon).toBeGreaterThan(-147.8);
      expect(m.lon).toBeLessThan(-147.7958);
    }
  });
  it('points their noses at the shore', () => {
    // Along the west edge the nose turns a quarter turn left of north, to face west.
    const west = moorings(square).find(m => m.lon < -147.7995 && Math.abs(m.lat - 64.8009) < 0.0002)!;
    expect(Math.sin(west.angle)).toBeCloseTo(1, 1);
  });
  it('finds room on the Fairbanks float pond', () => {
    expect(moorings((water as number[][][])[0][0]).length).toBeGreaterThan(50);
  });
});
