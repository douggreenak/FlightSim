import { describe, expect, it } from 'vitest';
import { withinAny, type FaiBuilding } from '../src/terrain/fai';

/** The plain test, with no box in front of it: what withinAny must keep answering. */
function plain(buildings: FaiBuilding[], lat: number, lon: number) {
  return buildings.some(({ ring }) => {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[i], ring[j]];
      if (a[0] > lat !== b[0] > lat && lon < ((b[1] - a[1]) * (lat - a[0])) / (b[0] - a[0]) + a[1]) odd = !odd;
    }
    return odd;
  });
}

describe('withinAny (the box test in front of the outline test)', () => {
  it('answers exactly as the plain outline test does', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const list: FaiBuilding[] = [];
    for (let k = 0; k < 40; k++) {
      const la = 64.8 + rnd() * 0.1, lo = -147.9 + rnd() * 0.2, n = 3 + Math.floor(rnd() * 6);
      const ring: [number, number][] = [];
      for (let i = 0; i < n; i++) ring.push([la + (rnd() - 0.5) * 0.004, lo + (rnd() - 0.5) * 0.008]);
      list.push({ kind: 'shed', ring, box: [la, lo, 10, 10, 0] });
    }
    let inside = 0;
    for (let i = 0; i < 20000; i++) {
      const la = 64.79 + rnd() * 0.12, lo = -147.92 + rnd() * 0.24;
      const want = plain(list, la, lo);
      if (want) inside++;
      expect(withinAny(list, la, lo)).toBe(want);
    }
    expect(inside).toBeGreaterThan(50);
  });
  it('is false for no outlines, and for a place far away', () => {
    expect(withinAny([], 64.8, -147.8)).toBe(false);
    const sq: FaiBuilding = { kind: 'hangar', ring: [[64.8, -147.8], [64.8, -147.79], [64.81, -147.79], [64.81, -147.8]], box: [64.805, -147.795, 10, 10, 0] };
    expect(withinAny([sq], 64.805, -147.795)).toBe(true);
    expect(withinAny([sq], 64.9, -147.795)).toBe(false);
    expect(withinAny([sq], 64.805, -146)).toBe(false);
  });
});
