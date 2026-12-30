import { describe, expect, it } from 'vitest';
import { createFlattener } from '../src/terrain/flatten';
import { children, decodeHeight, demTile, rootTiles, tilePoint, tileXY, wantsSplit } from '../src/terrain/tiles';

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
    expect(demTile({ z: 15, x: 2925, y: 8567 })).toEqual({ z: 11, x: 182, y: 535 });
    expect(demTile({ z: 8, x: 22, y: 66 })).toEqual({ z: 6, x: 5, y: 16 });
  });
  it('decodes elevation', () => expect(decodeHeight(128, 133, 128)).toBe(133.5));
});

describe('runway flattening', () => {
  const flatten = createFlattener([{ a: { lat: 64.8, lon: -147.88, elevFt: 436 }, b: { lat: 64.828, lon: -147.839, elevFt: 439 }, widthFt: 150 }]);
  it('levels the runway', () => expect(flatten({ lat: 64.814, lon: -147.8595 }, 150)).toBeCloseTo(437.5 * 0.3048, 1));
  it('leaves distant ground alone', () => expect(flatten({ lat: 64.814, lon: -147.8 }, 150)).toBe(150));
});
