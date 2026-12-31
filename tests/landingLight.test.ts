import { describe, expect, it } from 'vitest';
import { beamAdded, landingBeam } from '../src/atmosphere';
import { lampHaze, lampRange } from '../src/terrain/airport';

const on = Math.cos((3 * Math.PI) / 180);

describe('landing and taxi light', () => {
  it('has a soft edge: strength falls smoothly from the axis out to the rim, with no step', () => {
    let last = Infinity, biggest = 0;
    for (let deg = 0; deg <= 22; deg += 0.5) {
      const now = landingBeam(Math.cos((deg * Math.PI) / 180), 40, 0.1);
      expect(now).toBeLessThanOrEqual(last + 1e-9);
      if (last !== Infinity) biggest = Math.max(biggest, last - now);
      last = now;
    }
    expect(last).toBe(0);
    // The penumbra is a good third of the cone, so no half-degree step takes more than a small part of the peak.
    expect(biggest).toBeLessThan(0.1 * landingBeam(1, 40, 0.1));
  });
  it('thins out with distance and is gone before the horizon, so it never lights the sky line', () => {
    let last = Infinity;
    for (let d = 5; d <= 900; d += 25) {
      const now = landingBeam(1, d, 0.05);
      expect(now).toBeLessThanOrEqual(last);
      last = now;
    }
    expect(landingBeam(1, 900, 0.05)).toBe(0);
    expect(landingBeam(1, 20000, 0.0)).toBe(0);
  });
  it('is dimmer on ground seen at a grazing angle, and off when the light is off', () => {
    expect(landingBeam(1, 100, 0.02)).toBeLessThan(landingBeam(1, 100, 0.4));
    expect(landingBeam(1, 100, 0.2, 0)).toBe(0);
    expect(landingBeam(on, 30, 0.3)).toBeGreaterThan(0.2);
  });
  it('never blows a bright surface out to white', () => {
    for (const albedo of [0.2, 0.6, 1, 3]) for (const strength of [0.5, 2, 10, 100]) expect(beamAdded(albedo, strength)).toBeLessThan(0.65 + 1e-9);
    // Small amounts still add most of their share, so a dark road does not go dull.
    expect(beamAdded(0.3, 1)).toBeGreaterThan(0.22);
  });
});

describe('lamp reach against visibility', () => {
  it('carries past the met visibility at night, and is capped', () => {
    for (const vis of [1000, 4800, 16000]) expect(lampRange(vis)).toBeGreaterThan(vis * 2);
    expect(lampRange(58000)).toBe(90000);
    expect(lampRange(0)).toBeGreaterThan(0);
  });
  it('shows a lamp 3 NM out at vis 3, 6 and 10 miles, dimmer as the air thickens', () => {
    const d = 3 * 1852, seen = [3, 6, 10].map(sm => lampHaze(d, lampRange(sm * 1609)));
    expect(seen[0]).toBeLessThan(seen[1]);
    expect(seen[1]).toBeLessThan(seen[2]);
    expect(seen[0]).toBeGreaterThan(0.4);
  });
});
