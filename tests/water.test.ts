import { describe, expect, it } from 'vitest';
import data from '../public/data/water.json';
import { bends, curveLine, islands } from '../src/terrain/water';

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
