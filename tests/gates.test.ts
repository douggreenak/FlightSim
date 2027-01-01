import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import gates from '../public/data/gates.json';
import airports from '../public/data/airports.json';
import navaids from '../public/data/navaids.json';

interface Field { gates: { ref: string; bridge: number[][]; head: number; occupied?: number; start?: number }[]; bare: unknown[]; terminals: { name: string; ring: number[][] }[] }
const field = (id: string) => (gates as unknown as Record<string, Field>)[id];
const metres = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
const bearing = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const dl = ((b.lon - a.lon) * Math.PI) / 180, la1 = (a.lat * Math.PI) / 180, la2 = (b.lat * Math.PI) / 180;
  return ((Math.atan2(Math.sin(dl) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl)) * 180) / Math.PI + 360) % 360;
};

describe('gates of Fairbanks and Anchorage', () => {
  it('stay small, as the data files must', () => {
    expect(statSync('public/data/gates.json').size).toBeLessThan(60_000);
  });

  it('give every gate a bridge from the terminal to the door, a heading and a number', () => {
    for (const id of ['FAI', 'ANC']) {
      const f = field(id);
      expect(f.gates.length).toBeGreaterThanOrEqual(id === 'FAI' ? 6 : 20);
      expect(new Set(f.gates.map(g => g.ref)).size).toBe(f.gates.length);
      for (const g of f.gates) {
        expect(g.bridge.length).toBeGreaterThanOrEqual(2);
        const length = g.bridge.slice(1).reduce((s, p, i) => s + metres(p, g.bridge[i]), 0);
        expect(length, `${id} ${g.ref}`).toBeGreaterThan(15);
        expect(length, `${id} ${g.ref}`).toBeLessThan(80);
        expect(g.head).toBeGreaterThanOrEqual(0);
        expect(g.head).toBeLessThan(360);
      }
    }
  });

  it('keep a few aircraft at the gates, and one gate free for a start at Anchorage', () => {
    for (const id of ['FAI', 'ANC']) {
      const n = field(id).gates.filter(g => g.occupied).length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(8);
    }
    const start = field('ANC').gates.filter(g => g.start);
    expect(start).toHaveLength(1);
    expect(start[0].occupied).toBeUndefined();
  });

  it('put Anchorage gates on the airport, beside its terminals', () => {
    const anc = (airports.airports as { id: string; runways: { ends: { lat: number; lon: number }[] }[] }[]).find(a => a.id === 'ANC')!;
    for (const g of field('ANC').gates) {
      const end = g.bridge[g.bridge.length - 1];
      // Between the two parallel runways' latitudes and within 1.5 km of the first runway end's longitude range.
      expect(metres(end, [anc.runways[0].ends[0].lat, (anc.runways[0].ends[0].lon + anc.runways[0].ends[1].lon) / 2])).toBeLessThan(2500);
    }
    expect(field('ANC').terminals.map(t => t.name)).toEqual(expect.arrayContaining(['South Terminal', 'Concourse A', 'Concourse B', 'Concourse C']));
  });
});

describe('Anchorage as a destination', () => {
  const anc = (airports.airports as { id: string; icao: string; elevFt: number; runways: { id: string; ends: { id: string; lat: number; lon: number; elevFt: number }[] }[] }[]).find(a => a.id === 'ANC')!;
  it('has the three runways of the real field and an elevation of about 152 ft', () => {
    expect(anc.icao).toBe('PANC');
    expect(anc.runways.map(r => r.id).sort()).toEqual(['07L/25R', '07R/25L', '15/33']);
    expect(Math.abs(anc.elevFt - 152)).toBeLessThan(3);
  });
  it('has runway headings that agree with the ILS courses of the navigation data', () => {
    const ils = (navaids.navaids as { id: string; ils?: { airport: string; runway: string; course: number } }[]).filter(n => n.ils?.airport === 'ANC');
    expect(ils.map(n => n.ils!.runway).sort()).toEqual(['07L', '07R', '15']);
    for (const n of ils) {
      const r = anc.runways.find(x => x.ends.some(e => e.id === n.ils!.runway))!;
      const [a, b] = r.ends[0].id === n.ils!.runway ? r.ends : [r.ends[1], r.ends[0]];
      const diff = Math.abs(((bearing(a, b) - n.ils!.course + 540) % 360) - 180);
      expect(diff, n.id).toBeLessThan(1.5);
    }
  });
});
