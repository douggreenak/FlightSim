import { describe, expect, it } from 'vitest';
import { AURORA_GROUND_CAP, nightCast, STARLIGHT } from '../src/nightGround';
import { nightTreeColour } from '../src/terrain/trees';
import { vehicleLampShow } from '../src/terrain/traffic';

const luma = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

describe('the ground at night', () => {
  it('keeps the brightness whatever the cast', () => {
    for (const [moon, aurora] of [[0, 0], [1, 0], [0, 0.8], [0.6, 0.8]]) expect(luma(nightCast(moon, aurora))).toBeCloseTo(1, 5);
  });
  it('is near neutral: no channel far from any other (the old look was a saturated teal)', () => {
    for (const [moon, aurora] of [[0, 0], [1, 0], [0, 0.8], [1, 0.8]]) {
      const c = nightCast(moon, aurora);
      expect(Math.max(...c) / Math.min(...c)).toBeLessThan(1.25);
    }
  });
  it('caps the aurora: full northern lights tint the green by a few per cent only', () => {
    const quiet = nightCast(0, 0), wild = nightCast(0, 5);
    expect(wild[1] - quiet[1]).toBeLessThan(AURORA_GROUND_CAP * 1.01);
    expect(wild[1] - quiet[1]).toBeGreaterThan(0);
    expect(nightCast(0, 0.8)[1]).toBeCloseTo(nightCast(0, 5)[1], 6);
  });
  it('is whiter under a high full moon than under the stars alone', () => {
    const star = nightCast(0, 0), moon = nightCast(1, 0);
    expect(moon[2] / moon[0]).toBeLessThan(star[2] / star[0]);
    expect(STARLIGHT[2]).toBeGreaterThan(STARLIGHT[0]);
  });
});

describe('trees at night', () => {
  it('take the ground colour times about 0.7, not black', () => {
    const c = nightTreeColour(0.07, { x: 1, y: 1, z: 1 });
    expect(c.r).toBeGreaterThan(0.002);
    expect(c.r).toBeLessThan(0.05);
    expect(nightTreeColour(0.07, { x: 1, y: 1, z: 1 }, 1).r).toBeGreaterThan(c.r);
  });
  it('follow the ground brightness and the cast', () => {
    const dim = nightTreeColour(0.07, { x: 1, y: 1, z: 1 }), moon = nightTreeColour(0.16, { x: 1, y: 1, z: 1 });
    expect(moon.g).toBeGreaterThan(dim.g);
    const cool = nightTreeColour(0.07, { x: 0.9, y: 1, z: 1.1 });
    expect(cool.b).toBeGreaterThan(cool.r);
  });
});

describe('vehicle lamps', () => {
  it('show at low height and are gone well before the fields are a map', () => {
    expect(vehicleLampShow(50)).toBe(1);
    expect(vehicleLampShow(250)).toBe(1);
    expect(vehicleLampShow(700)).toBe(0);
    expect(vehicleLampShow(2000)).toBe(0);
    expect(vehicleLampShow(450)).toBeGreaterThan(0);
    expect(vehicleLampShow(450)).toBeLessThan(1);
  });
});

describe('the aircraft lamp glare', () => {
  it('shrinks when the eye is close, so the tail lamp is a lens and not a white disc', async () => {
    const { haloNear } = await import('../src/aircraft3d');
    expect(haloNear(2)).toBeCloseTo(0.35);
    expect(haloNear(8)).toBeLessThan(0.5);
    expect(haloNear(100)).toBe(1);
  });
});
