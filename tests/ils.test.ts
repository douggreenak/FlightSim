import { describe, expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import airports from '../public/data/airports.json';
import { readAdf } from '../src/nav/adf';
import { destination, distanceNm, wrap360 } from '../src/nav/geo';
import { navSource } from '../src/sim/autopilot';
import { isFrontLoc, readDme, readVor, type Navaid } from '../src/nav/vor';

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
  it('is off abeam the antenna or far away', () => {
    expect(readVor(ils, { ...destination(ils, course + 90, 3), altFt: 2000 }, 0).flag).toBe('OFF');
    expect(readVor(ils, approach(25), 0).flag).toBe('OFF');
  });
  it('has a back course behind the antenna, with reversed sensing and no glide slope', () => {
    const behind = (nm: number, offDeg = 0) => ({ ...destination(ils, wrap360(course + offDeg), nm), altFt: 2000 });
    const centre = readVor(ils, behind(5), 0);
    expect(centre.flag).toBe('LOC');
    expect(centre.back).toBe(true);
    expect(centre.glide).toBeNull();
    expect(centre.needle).toBeCloseTo(0, 1);
    // East of the line, flying the front-course heading, the course is to the left: the opposite of the front course.
    expect(readVor(ils, behind(5, 1.25), 0).needle).toBeCloseTo(-0.5, 1);
    expect(readVor(ils, behind(5, -1.25), 0).needle).toBeCloseTo(0.5, 1);
    expect(readVor(ils, approach(5), 0).back).toBeUndefined();
    expect(isFrontLoc(centre)).toBe(false);
    expect(isFrontLoc(readVor(ils, approach(5), 0))).toBe(true);
  });
  it('has a shorter back course, and nothing abeam', () => {
    expect(readVor(ils, { ...destination(ils, course, 14), altFt: 2000 }, 0).flag).toBe('OFF');
    expect(readVor(ils, { ...destination(ils, course + 90, 3), altFt: 2000 }, 0).flag).toBe('OFF');
  });
  it('is never captured by the autopilot', () => {
    const gps = { reading: { flag: 'FROM' as const, needle: 0, radial: 0 }, course: 0 };
    const nav = (r: ReturnType<typeof readVor>) => ({ reading: r, course });
    expect(navSource(true, nav(readVor(ils, approach(5), 0)), gps).reading.flag).toBe('LOC');
    expect(navSource(true, nav(readVor(ils, { ...destination(ils, course, 5), altFt: 2000 }, 0)), gps)).toBe(gps);
  });
  it('gives DME all round', () => {
    for (const bearing of [course, course + 90, course + 180, course + 270]) {
      expect(readDme(ils, { ...destination(ils, wrap360(bearing), 6), altFt: 2000 })!).toBeGreaterThan(5);
    }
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
