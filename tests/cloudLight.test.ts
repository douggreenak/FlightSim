import { describe, expect, it } from 'vitest';
import { cloudAmbient, nearestTown } from '../src/cloudLight';
import { cloudSunlight, murkPockets } from '../src/sky';

const amb = (sun: number, moonLit = 0, moonEl = -30) => {
  const { colour, strength } = cloudSunlight(sun, 2000);
  return cloudAmbient(sun, colour, strength, moonLit, moonEl);
};
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('cloud ambient light', () => {
  it('is gone by day, where the sky term of the shader takes over', () => {
    const a = amb(30);
    expect(Math.max(...a.top)).toBeLessThan(0.01);
    expect(Math.max(...a.under)).toBeLessThan(0.05);
    expect(Math.max(...a.warm)).toBe(0);
  });
  it('at sunset the shade is blue-violet, not red', () => {
    const { top } = amb(-1);
    expect(top[2]).toBeGreaterThan(top[0]);
    expect(lum(top)).toBeGreaterThan(0.05);
  });
  it('at sunset the undersides take a warm pink or orange glow', () => {
    const { warm, under } = amb(-0.5);
    expect(warm[0]).toBeGreaterThan(warm[2]);
    expect(warm[0]).toBeGreaterThan(0.1);
    expect(warm[0]).toBeGreaterThan(warm[1] * 1.5);
    // the general light under a cloud stays blue-violet, so that the shadow side is never a uniform red
    expect(under[2]).toBeGreaterThan(under[0]);
  });
  it('the sun-coloured rim is strong at sunset and gone when the sun is far down', () => {
    expect(Math.max(...amb(0).rim)).toBeGreaterThan(0.5);
    expect(Math.max(...amb(-20).rim)).toBe(0);
  });
  it('at night cloud is grey-blue (blue leads, never red), brighter with the moon up', () => {
    const dark = amb(-40).top, moon = amb(-40, 1, 45).top;
    expect(dark[2]).toBeGreaterThan(dark[0]);
    expect(moon[2]).toBeGreaterThan(moon[0]);
    expect(lum(moon)).toBeGreaterThan(lum(dark) * 4);
  });
  it('a moon below the horizon adds nothing', () => {
    expect(amb(-40, 1, -20).top).toEqual(amb(-40, 0, -20).top);
  });
  it('runs smoothly through twilight (no jump)', () => {
    let last = amb(10).top, worst = 0;
    for (let e = 10; e > -30; e -= 0.25) {
      const now = amb(e).top;
      worst = Math.max(worst, ...now.map((v, i) => Math.abs(v - last[i])));
      last = now;
    }
    expect(worst).toBeLessThan(0.02);
  });
});

describe('towns under cloud at night', () => {
  it('finds Fairbanks from its own centre and none in open country', () => {
    const t = nearestTown({ lat: 64.84, lon: -147.72 });
    expect(t && Math.hypot(t.east, t.north)).toBeLessThan(200);
    expect(nearestTown({ lat: 67.9, lon: -160 })).toBeNull();
  });
  it('gives east and north of the town as seen from the aircraft', () => {
    const t = nearestTown({ lat: 64.84, lon: -147.9 })!;
    expect(t.east).toBeGreaterThan(5000);
    expect(Math.abs(t.north)).toBeLessThan(500);
  });
});

describe('murk pockets', () => {
  it('stay between 0 and 1 and vary over a few hundred metres', () => {
    let lo = 1, hi = 0;
    for (let x = 0; x < 6000; x += 150) {
      const v = murkPockets(x, 1200, x * 0.4);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
    expect(hi - lo).toBeGreaterThan(0.4);
  });
  it('change smoothly', () => {
    expect(Math.abs(murkPockets(100, 500, 100) - murkPockets(102, 500, 100))).toBeLessThan(0.01);
  });
});
