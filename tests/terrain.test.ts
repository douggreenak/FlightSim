import { describe, expect, it } from 'vitest';
import { createFlattener, createClearway } from '../src/terrain/flatten';
import { alpineReach, children, decodeHeight, DETAIL, demTile, MOUNTAIN_SPAN_M, rootTiles, segmentsFor, tilePoint, tileXY, wantsSplit } from '../src/terrain/tiles';

const fai = { lat: 64.815, lon: -147.856 };

describe('tiles', () => {
  it('matches the standard tile numbering', () => {
    const t = tileXY(fai, 13);
    expect([Math.floor(t.x), Math.floor(t.y)]).toEqual([731, 2141]);
  });
  it('converts to a position and back', () => {
    const p = tilePoint({ z: 13, x: 731, y: 2141 }, 0.25, 0.75), t = tileXY(p, 13);
    expect([t.x, t.y]).toEqual([expect.closeTo(731.25, 6), expect.closeTo(2141.75, 6)]);
  });
  it('covers the position with root tiles and refines only nearby ones', () => {
    const roots = rootTiles(fai), c = tileXY(fai, 8);
    const home = roots.find(t => t.x === Math.floor(c.x) && t.y === Math.floor(c.y))!;
    expect(wantsSplit(home, fai, 100)).toBe(true);
    expect(wantsSplit(roots[0], fai, 100)).toBe(false);
    expect(children(home)).toHaveLength(4);
  });
  it('shares elevation tiles between map tiles', () => {
    expect(demTile({ z: 15, x: 2925, y: 8567 })).toEqual({ z: 12, x: 365, y: 1070 });
    expect(demTile({ z: 8, x: 22, y: 66 })).toEqual({ z: 6, x: 5, y: 16 });
    expect(demTile({ z: 13, x: 731, y: 2141 })).toEqual({ z: 11, x: 182, y: 535 });
  });
  it('reaches further out with a lower root zoom, and wraps at the date line', () => {
    const far = rootTiles(fai, 7);
    expect(far).toHaveLength(9);
    expect(far.every(t => t.z === 7)).toBe(true);
    const edge = rootTiles({ lat: 64, lon: 179.9 }, 7);
    expect(edge.every(t => t.x >= 0 && t.x < 128)).toBe(true);
    expect(new Set(edge.map(t => t.x)).size).toBe(3);
    expect(rootTiles({ lat: 85, lon: 0 }, 7).every(t => t.y >= 0)).toBe(true);
  });
  it('splits mountain tiles from further off, the wide ones most', () => {
    const c = tileXY(fai, 8), home = { z: 8, x: Math.floor(c.x) + 1, y: Math.floor(c.y) };
    // A tile next door but one: too far to split on the plain rule, close enough for a mountain.
    const away = { z: 8, x: home.x + 2, y: home.y };
    expect(wantsSplit(away, fai, 300, DETAIL.normal, false)).toBe(false);
    expect(wantsSplit(away, fai, 300, DETAIL.normal, true)).toBe(true);
    expect(alpineReach(7)).toBeGreaterThan(alpineReach(9));
    expect(alpineReach(9)).toBeGreaterThan(alpineReach(11));
    expect(alpineReach(12)).toBe(DETAIL.normal.alpine);
    // Low keeps the plain rule, and nothing splits past the finest zoom meant for mountains.
    expect(alpineReach(8, DETAIL.low)).toBeGreaterThanOrEqual(1);
    expect(wantsSplit({ z: 13, x: 1, y: 1 }, { lat: 63, lon: -151 }, 10, DETAIL.high, true)).toBe(false);
  });
  it('gives mountain tiles a finer mesh and finer elevation, only where the tier allows it', () => {
    expect(segmentsFor(10, MOUNTAIN_SPAN_M + 1, DETAIL.normal)).toBe(48);
    expect(segmentsFor(10, MOUNTAIN_SPAN_M + 1, DETAIL.high)).toBe(64);
    expect(segmentsFor(10, 300, DETAIL.normal)).toBe(32);
    expect(segmentsFor(15, 3000, DETAIL.normal)).toBe(32);
    expect(segmentsFor(10, 3000, DETAIL.low)).toBe(32);
    expect(segmentsFor(10, 3000, DETAIL.medium)).toBe(32);
    expect(demTile({ z: 10, x: 100, y: 200 }, true)).toEqual({ z: 9, x: 50, y: 100 });
    expect(demTile({ z: 15, x: 2925, y: 8567 }, true)).toEqual({ z: 12, x: 365, y: 1070 });
  });
  it('decodes elevation', () => expect(decodeHeight(128, 133, 128)).toBe(133.5));
});

describe('runway flattening', () => {
  const flatten = createFlattener([{ a: { lat: 64.8, lon: -147.88, elevFt: 436 }, b: { lat: 64.828, lon: -147.839, elevFt: 439 }, widthFt: 150 }]);
  it('levels the runway', () => expect(flatten({ lat: 64.814, lon: -147.8595 }, 150)).toBeCloseTo(437.5 * 0.3048, 1));
  it('leaves distant ground alone', () => expect(flatten({ lat: 64.814, lon: -147.8 }, 150)).toBe(150));
});

describe('runway approaches', () => {
  const clear = createClearway([{ a: { lat: 64, lon: -147, elevFt: 0 }, b: { lat: 64.02, lon: -147, elevFt: 0 }, widthFt: 150 }]);
  const east = (m: number) => -147 + m / (111320 * Math.cos((64 * Math.PI) / 180));
  it('are kept free of trees off both ends, spreading outward', () => {
    expect(clear({ lat: 63.997, lon: -147 })).toBe(true);
    expect(clear({ lat: 64.023, lon: -147 })).toBe(true);
    expect(clear({ lat: 63.997, lon: east(80) })).toBe(true);
    expect(clear({ lat: 63.999, lon: east(80) })).toBe(false);
  });
  it('end after 900 m and leave the sides to their trees', () => {
    expect(clear({ lat: 63.99, lon: -147 })).toBe(false);
    expect(clear({ lat: 64.01, lon: east(200) })).toBe(false);
  });
});

describe('ground filtering by tier', () => {
  it('asks for 16x anisotropy on High, falling to 2x on Low, powers of two each', () => {
    expect([DETAIL.high.aniso, DETAIL.normal.aniso, DETAIL.medium.aniso, DETAIL.low.aniso]).toEqual([16, 8, 4, 2]);
    for (const d of Object.values(DETAIL)) expect(Math.log2(d.aniso) % 1).toBe(0);
  });
});
