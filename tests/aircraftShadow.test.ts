import { describe, expect, it } from 'vitest';
import { blobSize, cast, strength } from '../src/aircraftShadow';

describe('aircraft contact blob', () => {
  it('is as long as the aircraft and a fraction as wide, within limits', () => {
    const [halfLong, halfWide] = blobSize(37);
    expect(halfLong).toBeCloseTo(18.5);
    expect(halfWide).toBeGreaterThan(2.5);
    expect(halfWide).toBeLessThan(5);
    const [, small] = blobSize(8.3);
    expect(small).toBeGreaterThan(0.8);
    expect(small).toBeLessThan(halfWide);
  });
});

describe('aircraft sun shadow', () => {
  it('falls away from the sun, further for higher parts', () => {
    const sun = { x: 0.5, y: 0.5, z: 0 };
    expect(cast(sun, 0, 10, 0, 0)[0]).toBeCloseTo(-10);
    expect(cast(sun, 0, 2, 0, 0)[0]).toBeCloseTo(-2);
  });
  it('fades under cloud and with height', () => {
    expect(strength(0.5, 0, 0)).toBe(1);
    expect(strength(0.5, 1, 0)).toBe(0);
    expect(strength(0.5, 0, 4000)).toBe(0);
  });
});
