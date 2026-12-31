import { describe, expect, it } from 'vitest';
import { blend, DEFAULT_GAIN, matchGain } from '../src/terrain/match';

const picture = (rgb: number[], n = 64) => Uint8ClampedArray.from(Array.from({ length: n }, () => [...rgb, 255]).flat());

describe('matching two satellites', () => {
  it('finds how much brighter the fine picture shows dark ground', () => {
    const g = matchGain(picture([20, 30, 20]), picture([40, 54, 36]))!;
    expect(g[0]).toBeCloseTo(2, 5);
    expect(g[1]).toBeCloseTo(1.8, 5);
    expect(g[2]).toBeCloseTo(1.8, 5);
  });
  it('is held to a sensible range', () => {
    const g = matchGain(picture([5, 5, 5]), picture([60, 60, 60]))!;
    expect(g).toEqual([2.4, 2.4, 2.4]);
    expect(matchGain(picture([20, 30, 20]), picture([10, 15, 10]))).toEqual([1, 1, 1]);
  });
  it('ignores snow, cloud and too little to go on', () => {
    expect(matchGain(picture([200, 200, 200]), picture([230, 230, 230]))).toBeNull();
    expect(matchGain(picture([20, 30, 20]), picture([230, 230, 230]))).toBeNull();
    expect(matchGain(picture([20, 30, 20], 5), picture([40, 54, 36], 5))).toBeNull();
  });
  it('eases toward a new measurement', () => {
    const g = blend(DEFAULT_GAIN, [2.1, 1.62, 1.0], 0.5);
    expect(g[0]).toBeCloseTo(1.9, 5);
    expect(g[1]).toBeCloseTo(1.62, 5);
    expect(g[2]).toBeCloseTo(1.275, 5);
  });
});
