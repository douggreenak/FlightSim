import { describe, expect, it } from 'vitest';
import { islands } from '../src/terrain/water';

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
