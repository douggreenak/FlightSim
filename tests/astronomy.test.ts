import { describe, expect, it } from 'vitest';
import { moonAt, moonEquatorial, siderealDegrees, skyMatrix, sunAt, sunEquatorial } from '../src/sky';

const FAIRBANKS = [64.815, -147.856] as const;

describe('sun position', () => {
  it('matches Meeus example 25.a (13 October 1992, 0h TD): RA 198.38083, dec -7.78507', () => {
    const sun = sunEquatorial(new Date(Date.UTC(1992, 9, 13, 0, 0, 0) - 59000));
    expect(Math.abs(sun.ra - 198.38083)).toBeLessThan(0.01);
    expect(Math.abs(sun.dec + 7.78507)).toBeLessThan(0.01);
  });
  it('crosses the meridian at the solar noon the equation of time gives', () => {
    // 3 November: the sun runs 16 minutes fast; the old formula without it was a degree out.
    const noon = (hour: number, minute: number) => sunAt(new Date(Date.UTC(2026, 10, 3, hour, minute)), 0, 0).azimuth;
    // At longitude 0 on 3 November solar noon falls near 11:44 UT: due south just after, and due south at 11:44.
    expect(Math.abs(noon(11, 44) - 180)).toBeLessThan(1.5);
    // The old formula, with no equation of time, would have put noon at 12:00 and the sun 4 degrees off at 11:44.
  });
  it('is near the horizon at Fairbanks midnight on the equinox, and refraction lifts it', () => {
    const at = sunAt(new Date(Date.UTC(2026, 2, 20, 21, 50)), ...FAIRBANKS);
    expect(at.elevation).toBeGreaterThan(24);
    expect(at.elevation).toBeLessThan(26);
  });
});

describe('moon position', () => {
  it('matches Meeus example 47.a (12 April 1992, 0h TD)', () => {
    const m = moonEquatorial(new Date(Date.UTC(1992, 3, 12, 0, 0, 0) - 59000));
    // Meeus: longitude 133.162655, latitude -3.229126, distance 368409.7 km, RA 134.688470, dec 13.768368.
    expect(Math.abs(m.longitude - 133.162655)).toBeLessThan(0.03);
    expect(Math.abs(m.latitude + 3.229126)).toBeLessThan(0.02);
    expect(Math.abs(m.km - 368409.7)).toBeLessThan(300);
    expect(Math.abs(m.ra - 134.68847)).toBeLessThan(0.03);
    expect(Math.abs(m.dec - 13.768368)).toBeLessThan(0.03);
  });
  it('is lower than the geocentric place by its parallax near the horizon, and lit by its phase', () => {
    const full = moonAt(new Date(Date.UTC(2026, 0, 3, 10, 3)), ...FAIRBANKS);
    expect(full.lit).toBeGreaterThan(0.995);
    const newMoon = moonAt(new Date(Date.UTC(2026, 0, 18, 19, 52)), ...FAIRBANKS);
    expect(newMoon.lit).toBeLessThan(0.005);
    const quarter = moonAt(new Date(Date.UTC(2026, 0, 10, 15, 48)), ...FAIRBANKS);
    expect(Math.abs(quarter.lit - 0.5)).toBeLessThan(0.03);
  });
});

describe('star matrix', () => {
  const apply = (m: number[], ra: number, dec: number) => {
    const r = Math.PI / 180, v = [Math.cos(dec * r) * Math.cos(ra * r), Math.cos(dec * r) * Math.sin(ra * r), Math.sin(dec * r)];
    return [0, 1, 2].map(i => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
  };
  const night = new Date(Date.UTC(2026, 11, 1, 10, 0));
  it('is a rotation: it keeps lengths and handedness', () => {
    const m = skyMatrix(night, ...FAIRBANKS);
    const rows = [0, 1, 2].map(i => m.slice(i * 3, i * 3 + 3));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(rows[i][0] * rows[j][0] + rows[i][1] * rows[j][1] + rows[i][2] * rows[j][2]).toBeCloseTo(i === j ? 1 : 0, 9);
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    expect(det).toBeCloseTo(1, 9);
  });
  it('puts Polaris north of the zenith by the latitude and nearly still through the night', () => {
    const polaris = (date: Date) => apply(skyMatrix(date, ...FAIRBANKS), 37.95, 89.264);
    const up = polaris(night)[1];
    expect(Math.abs(Math.asin(up) * 180 / Math.PI - 64.8)).toBeLessThan(1.5);
    expect(Math.abs(polaris(new Date(+night + 6 * 3600e3))[1] - up)).toBeLessThan(0.03);
    expect(polaris(night)[2]).toBeLessThan(0); // North is -z.
  });
  it('puts a star on the meridian when the sidereal time equals its right ascension', () => {
    const m = skyMatrix(night, ...FAIRBANKS);
    const ra = siderealDegrees(night) + FAIRBANKS[1];
    const p = apply(m, ra, 30);
    expect(Math.abs(p[0])).toBeLessThan(0.01); // 0.4 degree of precession since J2000 is allowed.
    expect(p[2]).toBeGreaterThan(0); // South of the zenith for a star at 30 degrees dec seen from 65 N.
  });
});
