import { describe, expect, it } from 'vitest';
import { GRID, treeSpots } from '../src/terrain/forest';

/** A GRID square filled with one colour, speckled by grain levels. */
function ground([r, g, b]: number[], grain: number) {
  const out = new Uint8ClampedArray(GRID * GRID * 4);
  for (let i = 0; i < GRID * GRID; i++) {
    const k = (i + Math.floor(i / GRID)) % 2 ? grain : -grain;
    out.set([r + k, g + k, b + k, 255], i * 4);
  }
  return out;
}

describe('forest', () => {
  it('plants on dark grainy green', () => expect(treeSpots(ground([50, 85, 55], 10)).length).toBeGreaterThan(GRID * GRID * 0.9));
  it('keeps every tree on its tile and clumps some into stands', () => {
    const spots = treeSpots(ground([50, 85, 55], 10));
    for (const [u, v] of spots) for (const c of [u, v]) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThan(1); }
    expect(spots.length).toBeGreaterThan(GRID * GRID * 1.2);
  });
  it('leaves smooth grass, pavement, water and pale ground bare', () => {
    for (const [colour, grain] of [[[70, 100, 70], 1], [[150, 150, 155], 10], [[45, 45, 30], 10], [[120, 160, 120], 10]] as const) {
      expect(treeSpots(ground([...colour], grain))).toHaveLength(0);
    }
  });
  it('plants more, inside the same square, when a wide tile asks for them', () => {
    const one = treeSpots(ground([50, 85, 55], 10)), two = treeSpots(ground([50, 85, 55], 10), 1);
    expect(two.length).toBe(one.length * 2);
    for (const [u, v] of two) expect(u >= 0 && u < 1 && v >= 0 && v < 1).toBe(true);
  });
});
