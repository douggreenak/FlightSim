import { describe, expect, it } from 'vitest';
import { calibrate, indicatedAltitude, windAt } from '../src/sim/instruments';

describe('altimeter', () => {
  it('reads high when set higher than the real pressure', () => {
    expect(indicatedAltitude(3000, 30.02, 29.92)).toBeCloseTo(3100);
    expect(indicatedAltitude(3000, 29.92, 29.92)).toBe(3000);
  });
});
describe('wind layers', () => {
  it('blends with height, the short way round north', () => {
    expect(windAt(500, [350, 10], [30, 30])).toEqual([350, 10]);
    expect(windAt(4000, [350, 10], [30, 30])).toEqual([10, 20]);
    expect(windAt(9000, [350, 10], [30, 30])).toEqual([30, 30]);
    expect(windAt(9000, [350, 10], null)).toEqual([350, 10]);
  });
});
describe('joystick calibration', () => {
  it('stretches a short, off-centre axis to full travel', () => {
    const c = { min: -0.8, centre: 0.1, max: 0.9 };
    expect([calibrate(-0.8, c), calibrate(0.1, c), calibrate(0.9, c), calibrate(0.5, c)]).toEqual([-1, 0, 1, expect.closeTo(0.5)]);
  });
});
