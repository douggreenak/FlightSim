import { describe, expect, it } from 'vitest';
import { auroraFor, DEFAULT_KP, fetchKp, fieldLean, moonWash, parseKp } from '../src/aurora';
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
  it('has the oval overhead at Fairbanks near Kp 5, low in the north before, and south of it in a storm', () => {
    expect(Math.abs(auroraFor(5, 64.8).arcKm)).toBeLessThan(60);
    // The arc's lower edge is at 100 km: its elevation is atan(100 / distance).
    const elevation = (km: number) => (Math.atan2(100, km) * 180) / Math.PI;
    expect(elevation(auroraFor(1, 64.8).arcKm)).toBeLessThan(25);
    expect(elevation(auroraFor(3, 64.8).arcKm)).toBeGreaterThan(25);
    expect(elevation(auroraFor(3, 64.8).arcKm)).toBeLessThan(50);
    expect(auroraFor(8, 64.8).arcKm).toBeLessThan(-100);
  });
  it('keeps a low northern curtain in the windscreen of a cockpit looking north, at every Kp from a faint Kp 3', () => {
    // Apparent elevation of the curtain's 100 km edge, with the Earth's curve lifting far things (the shader's auLift).
    const apparent = (km: number) => {
      const target = 100 / km; // tan of the flat-Earth elevation; the shader reads it as tan(e) + lift(e) with y = sin e.
      let lo = 0, hi = 0.5;
      for (let i = 0; i < 40; i++) {
        const e = (lo + hi) / 2, y = Math.sin(e);
        if ((y + 0.07 * Math.exp(-5 * y)) / Math.cos(e) < target) lo = e; else hi = e;
      }
      return (lo * 180) / Math.PI;
    };
    for (const kp of [3, 5, 7, 9]) {
      const a = auroraFor(kp, 64.8);
      expect(apparent(a.lowKm)).toBeGreaterThan(2);
      expect(apparent(a.lowKm)).toBeLessThan(9);
      expect(a.lowGain).toBeGreaterThan(0.25);
    }
    expect(auroraFor(3, 64.8).lowGain).toBeLessThan(0.4);
    expect(auroraFor(6, 64.8).lowGain).toBeGreaterThan(0.8);
    expect(auroraFor(-1, 64.8).lowGain).toBe(0);
  });
  it('makes a display more active, and more spread out, with Kp', () => {
    expect(auroraFor(1, 64.8).activity).toBe(0);
    expect(auroraFor(9, 64.8).activity).toBe(1);
    expect(auroraFor(3, 64.8).activity).toBeGreaterThan(0);
    expect(auroraFor(3, 64.8).activity).toBeLessThan(auroraFor(6, 64.8).activity);
    expect(auroraFor(-1, 64.8).activity).toBe(0);
  });
  it('tilts the rays toward the magnetic zenith, 13 degrees south of the zenith at Fairbanks, and less the farther north', () => {
    const lean = fieldLean(64.8);
    expect(Math.atan(lean) * 180 / Math.PI).toBeGreaterThan(11.5);
    expect(Math.atan(lean) * 180 / Math.PI).toBeLessThan(14.5);
    expect(fieldLean(75)).toBeLessThan(lean);
    expect(fieldLean(-64.8)).toBeCloseTo(lean);
  });
  it('dims the lights a little under a bright high moon, and not at all without one', () => {
    expect(moonWash(0, 60)).toBe(1);
    expect(moonWash(1, -10)).toBe(1);
    expect(moonWash(1, 60)).toBeGreaterThan(0.6);
    expect(moonWash(1, 60)).toBeLessThan(0.7);
    expect(moonWash(0.5, 20)).toBeGreaterThan(moonWash(1, 60));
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
    expect(auroraFor(9, 64.8).spread).toBeGreaterThanOrEqual(3);
    expect(auroraFor(7, 64.8).spread).toBeGreaterThan(auroraFor(5, 64.8).spread);
    expect(auroraFor(-1, 64.8).spread).toBe(1);
  });
});
