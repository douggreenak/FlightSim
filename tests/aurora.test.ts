import { describe, expect, it } from 'vitest';
import { auroraFor, DEFAULT_KP, fetchKp, parseKp } from '../src/aurora';
import { readStars, starColour } from '../src/atmosphere';
import { readFileSync } from 'node:fs';

describe('NOAA Kp', () => {
  it('reads the newest value from the rows NOAA publishes, under a header row', () => {
    const rows = [['time_tag', 'Kp', 'a_running', 'station_count'], ['2026-12-30 18:00:00.000', '1.67', '6', '8'], ['2026-12-30 21:00:00.000', '4.33', '27', '8']];
    expect(parseKp(rows)).toBeCloseTo(4.33);
  });
  it('reads a list of objects too, and skips a last row that is empty', () => {
    expect(parseKp([{ time_tag: 'a', Kp: 2 }, { time_tag: 'b', Kp: 3.67 }])).toBeCloseTo(3.67);
    expect(parseKp([['t', 'Kp'], ['a', '2.0'], ['b', '']])).toBe(2);
  });
  it('gives nothing for a file it cannot read', () => {
    expect(parseKp(null)).toBeNull();
    expect(parseKp({ error: 'moved' })).toBeNull();
    expect(parseKp([['t', 'Kp'], ['a', 'x']])).toBeNull();
    expect(parseKp([['t', 'Kp'], ['a', '12']])).toBeNull();
  });
  it('fails quietly offline, on an error status and on bad JSON', async () => {
    expect(await fetchKp(100, (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch)).toBeNull();
    expect(await fetchKp(100, (async () => ({ ok: false })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchKp(100, (async () => ({ ok: true, json: async () => { throw new Error('bad'); } })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchKp(100, (async () => ({ ok: true, json: async () => [['t', 'Kp'], ['a', '5.33']] })) as unknown as typeof fetch)).toBeCloseTo(5.33);
  });
  it('has a usual night as its default', () => {
    expect(DEFAULT_KP).toBeGreaterThan(1);
    expect(DEFAULT_KP).toBeLessThan(5);
  });
});

describe('where the lights are', () => {
  it('moves the oval south and brightens it as Kp rises', () => {
    const quiet = auroraFor(1, 64.8), storm = auroraFor(8, 64.8);
    expect(quiet.arcKm).toBeGreaterThan(0);
    expect(storm.arcKm).toBeLessThan(0);
    expect(storm.strength).toBeGreaterThan(quiet.strength);
  });
  it('has the oval overhead at Fairbanks near Kp 4', () => {
    expect(Math.abs(auroraFor(4, 64.8).arcKm)).toBeLessThan(60);
  });
  it('sees less of a quiet oval from farther south, and turns off', () => {
    expect(auroraFor(2, 61).arcKm).toBeGreaterThan(auroraFor(2, 66).arcKm);
    expect(auroraFor(-1, 64.8).strength).toBe(0);
  });
});

describe('the star catalogue', () => {
  const file = readFileSync('public/data/sky/stars.bin');
  const stars = readStars(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  it('holds some nine thousand stars in a file of about sixty kilobytes', () => {
    expect(stars.count).toBeGreaterThan(8000);
    expect(stars.count).toBeLessThan(10000);
    expect(file.byteLength).toBeLessThan(100_000);
  });
  it('has Sirius, the brightest, at about right ascension 101.3 and declination -16.7', () => {
    const i = stars.magnitude.indexOf(Math.min(...stars.magnitude));
    expect(stars.magnitude[i]).toBeLessThan(-1.3);
    const [x, y, z] = [stars.direction[i * 3], stars.direction[i * 3 + 1], stars.direction[i * 3 + 2]];
    expect(Math.abs(((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360 - 101.3)).toBeLessThan(0.3);
    expect(Math.abs(Math.asin(z) * 180 / Math.PI + 16.7)).toBeLessThan(0.3);
  });
  it('keeps only stars a person can see, and gives unit directions', () => {
    expect(Math.max(...stars.magnitude)).toBeLessThanOrEqual(6.55);
    for (let i = 0; i < stars.count; i += 400) expect(Math.hypot(stars.direction[i * 3], stars.direction[i * 3 + 1], stars.direction[i * 3 + 2])).toBeCloseTo(1, 4);
  });
  it('is blue for hot stars and orange for cool ones', () => {
    const hot = starColour(-0.2), cool = starColour(1.6);
    expect(hot[2]).toBeGreaterThan(hot[0]);
    expect(cool[0]).toBeGreaterThan(cool[2]);
  });
  it('spreads the curtains wider the stronger the storm, so that they come overhead', () => {
    expect(auroraFor(2, 64.8).spread).toBe(1);
    expect(auroraFor(4, 64.8).spread).toBe(1);
    expect(auroraFor(9, 64.8).spread).toBeGreaterThan(3);
    expect(auroraFor(7, 64.8).spread).toBeGreaterThan(auroraFor(5, 64.8).spread);
    expect(auroraFor(-1, 64.8).spread).toBe(1);
  });
});
