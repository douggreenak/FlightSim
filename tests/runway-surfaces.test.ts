import { describe, expect, it } from 'vitest';
import data from '../public/data/airports.json';
import { isLoose } from '../src/terrain/airport';

interface Runway { id: string; widthFt: number; surface?: string; lit?: number }
const runway = (airport: string, id: string) =>
  (data.airports.find(a => a.id === airport)!.runways as Runway[]).find(r => r.id === id)!;

describe('runway surfaces', () => {
  it('say Fort Yukon is gravel, not a paved jet runway', () => {
    expect(runway('FYU', '04/22').surface).toBe('gravel');
    expect(isLoose(runway('FYU', '04/22').surface)).toBe(true);
  });

  it('keep the Fairbanks main runways paved and its short cross strip gravel', () => {
    expect(runway('FAI', '02L/20R').surface).toBe('paved');
    expect(runway('FAI', '02R/20L').surface).toBe('paved');
    expect(runway('FAI', '02/20').surface).toBe('gravel');
    expect(runway('FAI', '02W/20W').surface).toBe('water');
  });

  it('treat grass and dirt as loose, and a runway of unknown surface as paved', () => {
    expect(isLoose('turf')).toBe(true);
    expect(isLoose('paved')).toBe(false);
    expect(isLoose(undefined)).toBe(false);
  });

  it('give every runway a known kind of surface, bar a handful the lists lack', () => {
    const all = data.airports.flatMap(a => a.runways as Runway[]);
    const unknown = all.filter(r => !r.surface);
    expect(unknown.length).toBeLessThan(6);
    for (const r of all) if (r.surface) expect(['paved', 'gravel', 'turf', 'water']).toContain(r.surface);
  });

  it('has more gravel strips than paved runways in the interior', () => {
    const all = data.airports.flatMap(a => a.runways as Runway[]);
    expect(all.filter(r => r.surface === 'gravel').length).toBeGreaterThan(all.filter(r => r.surface === 'paved').length);
  });
});
