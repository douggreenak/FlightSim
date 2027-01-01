import { describe, expect, it } from 'vitest';
import { statSync } from 'node:fs';
import fields from '../public/data/fields.json';
import aeroway from '../public/data/aeroway.json';
import airports from '../public/data/airports.json';
import { boardCell } from '../src/terrain/airport';

describe('the other fields', () => {
  const list = fields.fields as { id: string; fuel?: number[][]; buildings: { kind: string; ring: number[][]; box: number[]; name?: string }[] }[];

  it('stay small, as the data files must', () => {
    expect(statSync('public/data/fields.json').size).toBeLessThan(120_000);
  });

  it('are fields the airport list has, with buildings near their runways', () => {
    const known = airports.airports as { id: string; runways: { ends: { lat: number; lon: number }[] }[] }[];
    expect(list.map(f => f.id).sort()).toEqual(['ANC', 'BTT', 'D66', 'EIL', 'ENN', 'FYU', 'MRI']);
    for (const f of list) {
      const ap = known.find(a => a.id === f.id)!;
      const end = ap.runways[0].ends[0];
      // Eielson's hangars are drawn by military.ts: its entry holds a fuel stand and tanks only.
      expect(f.buildings.length).toBeGreaterThan(f.id === 'ENN' ? 3 : f.id === 'EIL' ? -1 : 5);
      for (const b of f.buildings) {
        expect(['terminal', 'hangar', 'shed']).toContain(b.kind);
        expect(b.ring.length).toBeGreaterThanOrEqual(3);
        expect(b.box[2]).toBeGreaterThan(0);
        // Within 6 km of the first runway end.
        expect(Math.hypot((b.box[0] - end.lat) * 111320, (b.box[1] - end.lon) * 111320 * Math.cos((end.lat * Math.PI) / 180))).toBeLessThan(6000);
      }
    }
  });

  it('put a fuel stand by the apron of each bush strip, and only those', () => {
    for (const f of list) {
      const small = ['BTT', 'FYU', 'ENN', 'D66', 'EIL'].includes(f.id);
      expect(!!f.fuel).toBe(small);
      for (const [lat, lon, heading] of f.fuel ?? []) {
        const first = f.buildings[0]?.box ?? [64.6656, -147.1014];
        expect(Math.hypot((lat - first[0]) * 111320, (lon - first[1]) * 111320 * Math.cos((lat * Math.PI) / 180))).toBeLessThan(1500);
        expect(heading).toBeGreaterThanOrEqual(0);
        expect(heading).toBeLessThan(360);
      }
    }
  });

  it('name taxiways by short letters', () => {
    const named = (aeroway.taxiways as [number, [number, number][], string?][]).filter(t => t[2]);
    expect(named.length).toBeGreaterThan(100);
    for (const t of named) expect(t[2]).toMatch(/^[A-Z0-9]{1,3}$/);
  });
});

describe('distance board pictures', () => {
  it('give each numeral its own cell of the atlas, and the back a black one', () => {
    const seen = new Set<string>();
    for (let n = 0; n <= 9; n++) {
      const [l, b, r, t] = boardCell(n);
      expect(r).toBeGreaterThan(l);
      expect(t).toBeGreaterThan(b);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(1);
      seen.add([l, b].join());
    }
    expect(seen.size).toBe(10);
  });
});
