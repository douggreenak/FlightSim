import { describe, expect, it } from 'vitest';
import data from '../public/data/water.json';
import { bends, createWater, curveLine, islands, maskReach } from '../src/terrain/water';
import { tileWidthM, tileXY } from '../src/terrain/tiles';

describe('water outlines', () => {
  it('include the Tanana and Chena near Fairbanks as closed rings', () => {
    expect(data.length).toBeGreaterThan(500);
    const points = (data as number[][][]).flat().reduce((n, ring) => n + ring.length / 2, 0);
    expect(points).toBeGreaterThan(10000);
    expect((data as number[][][]).every(body => body.every(ring => ring.length % 2 === 0))).toBe(true);
  });
});

describe('rounding water outlines', () => {
  it('keeps square corners sharp', () => {
    expect(bends([0, 0, 100, 0, 100, 100, 0, 100], 10)).toEqual([null, null, null, null]);
  });
  it('rounds a gentle bend, no further than its reach or half an edge', () => {
    const [, middle] = bends([0, 0, 100, 0, 200, 30, 0, 200], 10);
    expect(middle![0]).toBeCloseTo(90);
    expect(Math.hypot(middle![2] - 100, middle![3])).toBeCloseTo(10);
    const [, short] = bends([0, 0, 4, 0, 8, 1, 0, 50], 10);
    expect(short![0]).toBeCloseTo(2);
  });
});

describe('rounding roads', () => {
  const trace = (line: number[], reach: number) => {
    const ops: string[] = [];
    const g = {
      moveTo: (x: number, y: number) => ops.push(`M${x},${y}`),
      lineTo: (x: number, y: number) => ops.push(`L${x},${y}`),
      quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => ops.push(`Q${cx},${cy},${x},${y}`),
    };
    curveLine(g, line, reach);
    return ops;
  };
  it('keeps both ends where they are and curves a hairpin through its tip', () => {
    const ops = trace([0, 0, 100, 0, 90, 10], 5);
    expect(ops[0]).toBe('M0,0');
    expect(ops.some(o => o.startsWith('Q100,0,'))).toBe(true);
    expect(ops.at(-1)).toBe('L90,10');
  });
  it('draws two points as they are', () => {
    expect(trace([0, 0, 5, 5], 5)).toEqual(['M0,0', 'L5,5']);
  });
});

/** A square ring from the corner (lat, lon) with this side, as lat, lon pairs. */
const square = (lat: number, lon: number, side: number, wide = 1) => [lat, lon, lat, lon + side * wide, lat + side, lon + side * wide, lat + side, lon, lat, lon];

describe('islands', () => {
  it('has none in a single ring', () => {
    expect(islands([square(0, 0, 1)])).toEqual([false]);
  });
  it('takes a ring wholly inside another for an island', () => {
    expect(islands([square(0, 0, 10), square(4, 4, 2)])).toEqual([false, true]);
  });
  it('does not take an island in an island for one', () => {
    expect(islands([square(0, 0, 10), square(2, 2, 6), square(4, 4, 2)])).toEqual([false, true, false]);
  });
  it('keeps two overlapping outlines as water, so no wedge is cut from the river', () => {
    expect(islands([square(0, 0, 10), square(5, 5, 10)])).toEqual([false, false]);
  });
  it('does not mix up latitude and longitude', () => {
    expect(islands([square(0, 0, 10, 3), square(4, 20, 2)])).toEqual([false, true]);
    expect(islands([square(0, 0, 10, 3), square(4, 35, 2)])).toEqual([false, false]);
  });
  it('keeps separate rings as water', () => {
    expect(islands([square(0, 0, 1), square(5, 5, 1)])).toEqual([false, false]);
  });
});

describe('the shore band beside mapped water (#210)', () => {
  // The Chena at Fairbanks, at every zoom a tile of it is drawn at.
  const at = (z: number) => {
    const p = tileXY({ lat: 64.84, lon: -147.7 }, z);
    return tileWidthM({ z, x: Math.floor(p.x), y: Math.floor(p.y) });
  };
  it('reaches the same number of metres whatever the tile size, until a texel is wider than that', () => {
    for (const z of [15, 14]) {
      const { step } = maskReach(4.5, at(z), 256);
      expect(step * at(z)).toBeCloseTo(Math.max(4.5, (at(z) / 256) * 0.75), 6);
    }
    // At zoom 16 and the four times finer mask near roads, the reach is the asked one.
    expect(maskReach(4.5, at(16), 1024).step * at(16)).toBeCloseTo(4.5, 6);
    // The old reach, three and a half texels, was seven times wider on a zoom-13 tile than on a zoom-16 one.
    const old = (z: number) => 3.5 * (at(z) / 256);
    expect(old(13) / old(16)).toBeCloseTo(8);
    const now = (z: number) => maskReach(4.5, at(z), 256).step * at(z);
    expect(now(13) / now(16)).toBeLessThan(old(13) / old(16) / 2);
  });
  it('blurs to the same width in metres on masks of any size', () => {
    const width = (z: number, px: number) => (at(z) / px) * 2 ** maskReach(14, at(z), px).lod;
    expect(width(16, 256)).toBeCloseTo(14, 3);
    expect(width(15, 1024)).toBeCloseTo(14, 3);
    // A coarse tile cannot be blurred less than it was drawn.
    expect(maskReach(5, at(13), 256).lod).toBe(0);
  });
});

describe('water under a point', () => {
  // A lake with an island: rings are (lat, lon, lat, lon, ...).
  const lake = [[0, 0, 0, 10, 10, 10, 10, 0], [4, 4, 4, 6, 6, 6, 6, 4]];
  const w = createWater();
  w.load([lake]);
  it('is true on the water, false on the shore, beyond it and on an island', () => {
    expect(w.at(2, 2)).toBe(true);
    expect(w.at(5, 5)).toBe(false);
    expect(w.at(11, 5)).toBe(false);
    expect(w.at(-1, -1)).toBe(false);
  });
  it('does not put the Fairbanks runway on the water', () => {
    const real = createWater();
    real.load(data as number[][][]);
    expect(real.at(64.8032, -147.885)).toBe(false);
  });
});
