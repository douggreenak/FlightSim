import { describe, expect, it } from 'vitest';
import { relief } from '../src/terrain/relief';

const at = { lat: 63.07, lon: -151.0 };

describe('relief', () => {
  it('leaves lowland and the sea alone', () => {
    expect(relief(at, 0)).toBe(0);
    expect(relief(at, 800)).toBe(0);
    expect(relief(at, 1300)).toBe(0);
  });
  it('is the same every time and bounded', () => {
    expect(relief(at, 4000)).toBe(relief(at, 4000));
    for (let i = 0; i < 200; i++) {
      const d = relief({ lat: 63 + i * 0.0013, lon: -151 + i * 0.0021 }, 3000);
      expect(Math.abs(d)).toBeLessThanOrEqual(42);
    }
  });
  it('varies from place to place, and by more where the ground is higher', () => {
    const run = (h: number) => Array.from({ length: 100 }, (_, i) => relief({ lat: 63 + i * 0.001, lon: -151 }, h));
    const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
    expect(spread(run(3000))).toBeGreaterThan(10);
    expect(spread(run(1600))).toBeLessThan(spread(run(3000)));
  });
  it('is continuous', () => {
    const a = relief(at, 3000), b = relief({ lat: at.lat + 1e-6, lon: at.lon }, 3000);
    expect(Math.abs(a - b)).toBeLessThan(0.1);
  });
  it('leaves out ridges a coarse mesh could not hold', () => {
    const fine = relief(at, 3500, 0), coarse = relief(at, 3500, 100);
    const finest = Array.from({ length: 50 }, (_, i) => relief({ lat: 63 + i * 0.0004, lon: -151 }, 3500, 0) - relief({ lat: 63 + i * 0.0004, lon: -151 }, 3500, 100));
    expect(finest.some(v => Math.abs(v) > 0.5)).toBe(true);
    expect(Number.isFinite(fine + coarse)).toBe(true);
  });
});
