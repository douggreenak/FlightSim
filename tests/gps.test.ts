import { describe, expect, it } from 'vitest';
import { destination } from '../src/nav/geo';
import { createGps, gpsReading, parseRoute } from '../src/nav/gps';

const a = { id: 'A', lat: 64.8, lon: -148 };
const b = { id: 'B', ...destination(a, 90, 20) };
const c = { id: 'C', ...destination(b, 0, 10) };

describe('GPS', () => {
  it('reads a typed route', () => {
    const find = (id: string) => ({ A: a, B: b })[id as 'A' | 'B'];
    expect(parseRoute(' a, b ', find)).toHaveLength(2);
    expect(parseRoute('a zz', find)).toBe('Unknown waypoint ZZ');
  });
  it('flies direct from the present position', () => {
    const gps = createGps();
    gps.load([b], a);
    const d = gps.update(a)!;
    expect([d.to, Math.round(d.distanceNm)]).toEqual(['B', 20]);
  });
  it('says fly right when left of track', () => {
    const gps = createGps();
    gps.load([a, b], a);
    const d = gps.update(destination(destination(a, 90, 10), 0, 0.5))!; // half a mile north, heading east
    expect(d.xtkNm).toBeCloseTo(-0.5, 1);
    expect(gpsReading(d)).toMatchObject({ flag: 'TO' });
    expect(gpsReading(d).needle).toBeCloseTo(0.5, 1);
  });
  it('moves to the next leg at each waypoint, and shows FROM past the end', () => {
    const gps = createGps();
    gps.load([a, b, c], a);
    expect(gps.update(destination(a, 90, 10))!.to).toBe('B');
    expect(gps.update(destination(a, 90, 19.8))!.to).toBe('C');
    expect(gpsReading(gps.update(destination(c, 0, 3))!).flag).toBe('FROM');
  });
});
