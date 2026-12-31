import { describe, expect, it } from 'vitest';
import { exposureFor, glareStrength } from '../src/post';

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

describe('lens glare', () => {
  it('is full with the sun in the picture and gone with it behind the camera', () => {
    expect(glareStrength(0.2, -0.3, false, 30)).toBeGreaterThan(0.9);
    expect(glareStrength(0, 0, true, 30)).toBe(0);
  });
  it('fades over the margin outside the edge and is gone further out', () => {
    const edge = glareStrength(0.95, 0, false, 30), out = glareStrength(1.1, 0, false, 30);
    expect(edge).toBeGreaterThan(out);
    expect(out).toBeGreaterThan(0);
    expect(glareStrength(1.3, 0, false, 30)).toBe(0);
  });
  it('is stronger with the sun low, and none once it is well below the horizon', () => {
    expect(glareStrength(0, 0, false, 3)).toBeGreaterThan(glareStrength(0, 0, false, 40));
    expect(glareStrength(0, 0, false, -5)).toBe(0);
  });
});
