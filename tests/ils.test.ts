import { describe, expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import airports from '../public/data/airports.json';
import { readAdf } from '../src/nav/adf';
import { destination, distanceNm, wrap360 } from '../src/nav/geo';
import { readDme, readVor, type Navaid } from '../src/nav/vor';

const navaids = data.navaids as Navaid[];
const ils = navaids.find(n => n.id === 'I-CNA')!;
const course = ils.ils!.course, glide = ils.ils!.glide!;

/** A point nm out on the approach, off course by degrees and at a glide angle from the antenna. */
function approach(nm: number, offDeg = 0, angle = glide.angle) {
  const range = distanceNm(ils, glide) + nm;
  const at = destination(ils, wrap360(course + 180 + offDeg), range);
  return { ...at, altFt: glide.elevFt + distanceNm(glide, at) * 6076.12 * Math.tan((angle * Math.PI) / 180) };
}

describe('Fairbanks ILS 02L', () => {
  it('is aligned with its runway', () => {
    const ends = airports.airports.find(a => a.id === 'FAI')!.runways.flatMap<{ id: string; trueHeading: number | null }>(r => r.ends);
    const end = ends.find(e => e.id === '02L')!;
    expect(ils.freq).toBe(109.1);
    expect(Math.abs(course - end.trueHeading!)).toBeLessThan(1);
  });
  it('centres on the path', () => {
    const r = readVor(ils, approach(5), 0);
    expect(r.flag).toBe('LOC');
    expect(r.needle).toBeCloseTo(0, 1);
    expect(r.glide!).toBeCloseTo(0, 1);
  });
  it('says fly right when left of course, whatever the OBS', () => {
    for (const obs of [0, 180]) expect(readVor(ils, approach(5, 1.25), obs).needle).toBeCloseTo(0.5, 1);
    expect(readVor(ils, approach(5, -1.25), 0).needle).toBeCloseTo(-0.5, 1);
  });
  it('says fly up when below the glide slope', () => {
    expect(readVor(ils, approach(5, 0, 2.65), 0).glide!).toBeCloseTo(0.5, 1);
    expect(readVor(ils, approach(5, 0, 3.7), 0).glide!).toBeCloseTo(-1, 1);
  });
  it('is off behind the runway or far away', () => {
    expect(readVor(ils, { ...destination(ils, course, 3), altFt: 2000 }, 0).flag).toBe('OFF');
    expect(readVor(ils, approach(25), 0).flag).toBe('OFF');
  });
  it('gives DME', () => expect(readDme(ils, approach(5))!).toBeGreaterThan(5));
});

describe('ADF', () => {
  const ndb = navaids.find(n => n.id === 'CUN')!;
  const south = { ...destination(ndb, 180, 10), altFt: 3000 };
  it('points relative to the nose', () => {
    expect(readAdf(ndb, south, 0)).toBeCloseTo(0, 1);
    expect(readAdf(ndb, south, 90)).toBeCloseTo(270, 1);
  });
  it('has no signal far away', () => expect(readAdf(ndb, { ...destination(ndb, 180, 80), altFt: 3000 }, 0)).toBeNull());
  it('ignores other stations', () => expect(readAdf(ils, south, 0)).toBeNull());
});
