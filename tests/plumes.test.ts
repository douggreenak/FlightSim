import { describe, expect, it } from 'vitest';
import { puffAt } from '../src/terrain/plumes';

describe('steam plume', () => {
  it('goes straight up in calm air', () => {
    const p = puffAt(30, 270, 0);
    expect(Math.hypot(p.x, p.z)).toBe(0);
    expect(p.y).toBeGreaterThan(80);
  });
  it('drifts downwind, and lower in a stronger wind', () => {
    const p = puffAt(30, 270, 10); // A west wind carries it east.
    expect(p.x).toBeGreaterThan(100);
    expect(Math.abs(p.z)).toBeLessThan(0.001);
    expect(p.y).toBeLessThan(puffAt(30, 270, 0).y);
    expect(puffAt(30, 0, 10).z).toBeGreaterThan(100); // A north wind carries it south.
  });
});
