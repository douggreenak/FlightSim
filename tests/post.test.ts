import { describe, expect, it } from 'vitest';
import { exposureFor } from '../src/post';

describe('exposure', () => {
  it('opens up in the dark, by about a stop at most', () => {
    expect(exposureFor(1)).toBeCloseTo(0.97, 2);
    expect(exposureFor(0.07)).toBeCloseTo(1.27, 2);
    expect(exposureFor(0.07) / exposureFor(1)).toBeLessThan(1.4);
  });
  it('never gets brighter as the light grows', () => {
    for (let d = 0.07; d < 1; d += 0.05) expect(exposureFor(d + 0.05)).toBeLessThanOrEqual(exposureFor(d));
  });
  it('holds steady outside the range of ground brightness', () => {
    expect(exposureFor(0)).toBe(exposureFor(0.07));
    expect(exposureFor(3)).toBe(exposureFor(1));
  });
});
