import { describe, expect, it } from 'vitest';
import { EMPTY_LBS, PAYLOAD_LBS, flightDirector, vSpeeds, weightLbs } from '../src/sim/vspeeds';

describe('737 reference speeds', () => {
  it('rise with weight, and keep their order', () => {
    const light = vSpeeds(weightLbs(5000)), heavy = vSpeeds(weightLbs(40000));
    expect(heavy.vref30).toBeGreaterThan(light.vref30);
    for (const v of [light, heavy]) {
      expect(v.v1).toBeLessThan(v.vr);
      expect(v.vr).toBeLessThan(v.v2);
      expect(v.vref40).toBeLessThan(v.vref30);
      const speeds = v.manoeuvre.map(([kts]) => kts);
      expect(speeds).toEqual([...speeds].sort((a, b) => b - a));
    }
  });
  it('count the empty aeroplane, its load and the fuel', () => {
    expect(weightLbs(10000)).toBe(EMPTY_LBS + PAYLOAD_LBS + 10000);
    expect(weightLbs(-5)).toBe(EMPTY_LBS + PAYLOAD_LBS);
  });
  it('are plausible for a 737 MAX 8 at about 150,000 lb', () => {
    const v = vSpeeds(150000);
    expect(v.vref30).toBe(143);
    expect(v.vr).toBe(145);
  });
});

describe('flight director', () => {
  it('shows how far the bank and pitch are from what is steered for', () => {
    expect(flightDirector({ roll: 15, pitch: 4 }, 5, 1)).toEqual({ roll: 10, pitch: 3 });
    expect(flightDirector({ roll: null, pitch: 2 }, 0, 5)).toEqual({ roll: null, pitch: -3 });
  });
});
