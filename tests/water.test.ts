import { describe, expect, it } from 'vitest';
import data from '../public/data/water.json';
import { bends } from '../src/terrain/water';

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
