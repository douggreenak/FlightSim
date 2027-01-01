import { describe, expect, it } from 'vitest';
import { faintStars, starCore, starCrowding } from '../src/atmosphere';
import { readFileSync, statSync } from 'node:fs';

/** Galactic latitude in degrees of an equatorial unit direction (the pole is at RA 192.86, Dec +27.13). */
const galacticLatitude = (x: number, y: number, z: number) => Math.asin(-0.8676661490 * x - 0.1980763734 * y + 0.4559837762 * z) * 180 / Math.PI;

describe('faint stars', () => {
  const faint = faintStars(8000);
  it('makes what it was asked for, as unit directions, the same every time', () => {
    expect(faint.count).toBe(8000);
    for (let i = 0; i < faint.count; i += 500) expect(Math.hypot(faint.direction[i * 3], faint.direction[i * 3 + 1], faint.direction[i * 3 + 2])).toBeCloseTo(1, 4);
    const again = faintStars(8000);
    expect(Array.from(again.direction.slice(0, 30))).toEqual(Array.from(faint.direction.slice(0, 30)));
  });
  it('stays fainter than the catalogue and gets more numerous toward the faint end', () => {
    expect(Math.min(...faint.magnitude)).toBeGreaterThanOrEqual(6.5);
    expect(Math.max(...faint.magnitude)).toBeLessThanOrEqual(9.3);
    const faintest = faint.magnitude.filter(m => m > 8.0).length, brightest = faint.magnitude.filter(m => m < 7.3).length;
    expect(faintest).toBeGreaterThan(brightest);
  });
  it('crowds along the Milky Way', () => {
    let band = 0;
    for (let i = 0; i < faint.count; i++) if (Math.abs(galacticLatitude(faint.direction[i * 3], faint.direction[i * 3 + 1], faint.direction[i * 3 + 2])) < 12) band++;
    // A strip 12 degrees either side of the plane is 21 per cent of the sky.
    expect(band / faint.count).toBeGreaterThan(0.45);
  });
  it('rates the galactic centre denser than the pole', () => {
    // The galactic centre is at RA 266.4, Dec -29.0; the north galactic pole at RA 192.86, Dec +27.13.
    const unit = (ra: number, dec: number) => [Math.cos(dec * Math.PI / 180) * Math.cos(ra * Math.PI / 180), Math.cos(dec * Math.PI / 180) * Math.sin(ra * Math.PI / 180), Math.sin(dec * Math.PI / 180)] as const;
    expect(starCrowding(...unit(266.4, -29.0))).toBeGreaterThan(4 * starCrowding(...unit(192.86, 27.13)));
  });
});

describe('star brightness', () => {
  it('falls with magnitude, never passes 1, and keeps the faintest visible', () => {
    expect(starCore(-1.5)).toBe(1);
    expect(starCore(1)).toBeGreaterThan(starCore(3));
    expect(starCore(3)).toBeGreaterThan(starCore(6));
    expect(starCore(9)).toBeGreaterThan(0.01);
  });
});

describe('the Milky Way picture', () => {
  it('is a small file (under 150 KB), made by the script in tools/', () => {
    expect(statSync('public/data/sky/milkyway.jpg').size).toBeLessThan(150_000);
    expect(readFileSync('tools/make_sky_data.py', 'utf8')).toContain('def milky_way');
  });
});
