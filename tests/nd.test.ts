import { describe, expect, it } from 'vitest';
import { chartPoint, nd, ND_RANGES, ndRange, ndStep } from '../src/ui/panel737';

describe('navigation display map', () => {
  const own = { lat: 64.8, lon: -147.8 };
  const north = { lat: 64.8 + 10 / 60, lon: own.lon };
  const east = { lat: own.lat, lon: own.lon + 10 / 60 / Math.cos((own.lat * Math.PI) / 180) };

  it('puts a station ahead above the aircraft', () => {
    const [x, y] = chartPoint(own, 0)(north, 1);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(-10, 2);
  });

  it('is heading-up: facing east, a station to the east is straight ahead', () => {
    const [x, y] = chartPoint(own, 90)(east, 1);
    expect(x).toBeCloseTo(0, 2);
    expect(y).toBeCloseTo(-10, 2);
  });

  it('puts a station to the right of the nose on the right', () => {
    const [x, y] = chartPoint(own, 0)(east, 2);
    expect(x).toBeCloseTo(20, 1);
    expect(y).toBeCloseTo(0, 6);
    // Facing north-west, the same station is behind to the right.
    const [bx, by] = chartPoint(own, 315)(east, 1);
    expect(bx).toBeGreaterThan(0);
    expect(by).toBeGreaterThan(0);
  });

  it('steps the range within its limits', () => {
    nd.range = 0; ndStep(-1);
    expect(ndRange()).toBe(ND_RANGES[0]);
    ndStep(1); ndStep(1);
    expect(ndRange()).toBe(ND_RANGES[2]);
    ndStep(100);
    expect(ndRange()).toBe(ND_RANGES[ND_RANGES.length - 1]);
    nd.range = 3;
  });
});
