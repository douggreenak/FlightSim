import { describe, expect, it } from 'vitest';
import { GROUP_NAMES } from '../src/terrain/vegetation';
import { applyCurve, blend, CLASS_TINT, curve, CURVE_KNOTS, DEFAULT_GAIN, KNOT_COUNT, matchGain } from '../src/terrain/match';

const picture = (rgb: number[], n = 64) => Uint8ClampedArray.from(Array.from({ length: n }, () => [...rgb, 255]).flat());

describe('the curve from Sentinel to USGS', () => {
  it('fixes black and white and passes through its knots', () => {
    expect(curve(0)).toBe(0);
    expect(curve(1)).toBeCloseTo(1, 9);
    for (let i = 0; i <= KNOT_COUNT; i++) expect(curve((i / KNOT_COUNT) ** 2)).toBeCloseTo(CURVE_KNOTS[i], 9);
  });
  it('never goes down as the input goes up', () => {
    let last = 0;
    for (let x = 0; x <= 1.0001; x += 0.01) {
      expect(curve(x)).toBeGreaterThanOrEqual(last - 1e-9);
      last = curve(x);
    }
  });
  it('lifts forest by about half and leaves white alone', () => {
    expect(curve(0.14)).toBeGreaterThan(0.14 * 1.3);
    expect(curve(0.9)).toBeCloseTo(0.9, 1);
  });
  it('keeps the hue of the colour it brightens', () => {
    const [r, g, b] = applyCurve([0.06, 0.1, 0.07]);
    expect(r / g).toBeCloseTo(0.6, 5);
    expect(b / g).toBeCloseTo(0.7, 5);
    expect(g).toBeGreaterThan(0.1);
  });
});

describe('the tint of each land cover class', () => {
  it('has one for every group and keeps them modest', () => {
    expect(CLASS_TINT).toHaveLength(GROUP_NAMES.length);
    for (const t of CLASS_TINT) for (const v of t) expect(v).toBeGreaterThanOrEqual(0.75), expect(v).toBeLessThanOrEqual(1.35);
  });
  it('leaves what has no data, water, ice and towns alone', () => {
    for (const g of [0, 1, 11, 12]) expect(CLASS_TINT[g]).toEqual([1, 1, 1]);
  });
});

describe('matching two satellites', () => {
  it('finds what is left to brighten once the curve has done its part', () => {
    const coarse = [60, 70, 60], fine = [90, 100, 80];
    const g = matchGain(picture(coarse), picture(fine))!;
    for (let c = 0; c < 3; c++) expect(g[c]).toBeCloseTo(Math.min(1.45, Math.max(0.7, fine[c] / 255 / applyCurve(coarse.map(v => v / 255))[c])), 5);
  });
  it('is held to a sensible range', () => {
    expect(matchGain(picture([30, 30, 30]), picture([125, 125, 125]))).toEqual([1.45, 1.45, 1.45]);
    expect(matchGain(picture([100, 100, 100]), picture([5, 5, 5]))).toEqual([0.7, 0.7, 0.7]);
  });
  it('ignores snow, cloud and too little to go on', () => {
    expect(matchGain(picture([200, 200, 200]), picture([230, 230, 230]))).toBeNull();
    expect(matchGain(picture([20, 30, 20]), picture([230, 230, 230]))).toBeNull();
    expect(matchGain(picture([20, 30, 20], 5), picture([40, 54, 36], 5))).toBeNull();
  });
  it('starts from the sensors own colour difference and eases toward a new measurement', () => {
    const g = blend([1, 1, 1], [1.3, 0.8, 1.0], 0.5);
    expect(g[0]).toBeCloseTo(1.15, 5);
    expect(g[1]).toBeCloseTo(0.9, 5);
    expect(g[2]).toBeCloseTo(1.0, 5);
    expect(DEFAULT_GAIN[2]).toBeLessThan(1);
  });
});
