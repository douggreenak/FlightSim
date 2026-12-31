import { describe, expect, it } from 'vitest';
import { earthShadowHeight, sunReaches } from '../src/terrain/sunShadow';

describe('the Earth\'s shadow on the mountains', () => {
  it('is no height at all while the sun is up or just set', () => {
    expect(earthShadowHeight(10)).toBe(0);
    expect(earthShadowHeight(-0.3)).toBe(0);
  });
  it('climbs as the sun sinks: Denali alone is lit at a few degrees down, then nothing', () => {
    const [a, b, c, d] = [-1, -2, -3, -4].map(earthShadowHeight);
    expect(a).toBeGreaterThan(100);
    expect(a).toBeLessThan(500);
    expect(b).toBeGreaterThan(1500);
    expect(b).toBeLessThan(a * 12);
    // The great summit (6,190 m) is lit down to about 3 degrees, the Alaska Range's lower peaks sooner.
    expect(c).toBeGreaterThan(2000);
    expect(c).toBeLessThan(6190);
    expect(d).toBeGreaterThan(6190);
    expect(c).toBeGreaterThan(b);
  });
});

describe('a ray toward the sun', () => {
  const flat = () => 100;
  const dir: [number, number] = [1, 0];
  it('reaches a point on open ground', () => {
    expect(sunReaches(flat, 0, 100, 0, dir, Math.tan(0.05))).toBe(1);
  });
  it('is stopped by a ridge toward the sun that stands above the ray', () => {
    // A ridge 600 m high, 5 km off, with the sun 3 degrees up: the ray is 262 m up over it.
    const ridge = (x: number) => (x > 4800 && x < 5600 ? 700 : 100);
    expect(sunReaches(ridge, 0, 100, 0, dir, Math.tan(0.0524))).toBe(0);
    // The other way round, the ridge is behind.
    expect(sunReaches(ridge, 0, 100, 0, [-1, 0], Math.tan(0.0524))).toBe(1);
  });
  it('passes over a ridge lower than the ray, and a higher sun clears it', () => {
    const ridge = (x: number) => (x > 4800 && x < 5600 ? 700 : 100);
    expect(sunReaches(ridge, 0, 100, 0, dir, Math.tan(0.2))).toBe(1);
  });
  it('ignores ground it knows nothing of', () => {
    expect(sunReaches(() => null, 0, 100, 0, dir, 0.05)).toBe(1);
  });
  it('shades the valley floor on a December day and not the summit', () => {
    // A valley floor at 200 m between 2,000 m ranges either side, in the sun at 1.5 degrees.
    const range = (x: number) => (Math.abs(x) > 3000 ? 2000 : 200);
    const tan = Math.tan(0.0262);
    expect(sunReaches(range, 0, 200, 0, dir, tan)).toBe(0);
    expect(sunReaches(range, 3500, 2000, 0, dir, tan)).toBe(1);
  });
});
