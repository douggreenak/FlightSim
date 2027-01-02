import { describe, expect, it } from 'vitest';
import { frameOf, placeAt, planKit, wantsKit, SMALL_FIELD_M } from '../src/terrain/fieldKit';

// A 900 m gravel strip running north-east, about the size of a bush field.
const strip = { a: { lat: 66.9079, lon: -151.5387 }, b: { lat: 66.9135, lon: -151.5267 }, widthM: 45 };
const metres = (p: { lat: number; lon: number }, q: { lat: number; lon: number }) =>
  Math.hypot((q.lon - p.lon) * 111320 * Math.cos((p.lat * Math.PI) / 180), (q.lat - p.lat) * 111320);

describe('small-field kit', () => {
  it('places u along and v left of the runway', () => {
    const f = frameOf(strip);
    const end = placeAt(f, f.lengthM, 0);
    expect(metres(end, strip.b)).toBeLessThan(0.5);
    // Left of a north-east runway is north-west: the latitude rises and the longitude falls.
    const left = placeAt(f, 0, 20);
    expect(left.lat).toBeGreaterThan(strip.a.lat);
    expect(left.lon).toBeLessThan(strip.a.lon);
  });

  it('is the same for the same field every time, and differs between fields', () => {
    expect(planKit('BTT', strip)).toEqual(planKit('BTT', strip));
    const other = planKit('ENN', strip);
    expect(JSON.stringify(other.huts)).not.toEqual(JSON.stringify(planKit('BTT', strip).huts));
  });

  it('keeps the apron clear of the runway and its lane joins the two', () => {
    for (const id of ['BTT', 'ENN', 'D66', 'FYU', 'AAA', 'ZZZ']) {
      const k = planKit(id, strip);
      const [u0, v0, u1, v1] = k.gravel[0], [lu0, lv0, lu1, lv1] = k.gravel[1];
      const nearV = Math.min(Math.abs(v0), Math.abs(v1)), farV = Math.max(Math.abs(v0), Math.abs(v1));
      expect(nearV).toBeGreaterThan(strip.widthM / 2 + 30);
      expect(u0).toBeGreaterThan(20);
      expect(u1).toBeLessThan(frameOf(strip).lengthM - 20);
      // The lane runs from the runway's shoulder to the apron's near side, inside the apron's span along the runway.
      expect(Math.min(Math.abs(lv0), Math.abs(lv1))).toBeLessThan(strip.widthM / 2 + 5);
      expect(Math.max(Math.abs(lv0), Math.abs(lv1))).toBeGreaterThanOrEqual(nearV - 1e-6);
      expect(lu0).toBeGreaterThanOrEqual(u0);
      expect(lu1).toBeLessThanOrEqual(u1);
      // Huts stand behind the apron, away from the runway; at most two; drums and dots are on the right places.
      expect(k.huts.length).toBeGreaterThanOrEqual(1);
      expect(k.huts.length).toBeLessThanOrEqual(2);
      for (const h of k.huts) expect(Math.abs(h.v)).toBeGreaterThan(farV);
      expect(k.dots.length).toBeGreaterThanOrEqual(12);
      for (const [u, v] of k.dots) { expect(u).toBeGreaterThan(u0); expect(u).toBeLessThan(u1); expect(Math.abs(v)).toBeGreaterThan(nearV); expect(Math.abs(v)).toBeLessThan(farV); expect(Math.sign(v)).toBe(k.side); }
      expect(k.drums.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('is for short runways only', () => {
    expect(wantsKit(strip)).toBe(true);
    expect(wantsKit(null)).toBe(false);
    const long = { a: { lat: 64.68, lon: -147.12 }, b: { lat: 64.68 + (SMALL_FIELD_M + 500) / 111320, lon: -147.12 }, widthM: 45 };
    expect(wantsKit(long)).toBe(false);
  });
});
