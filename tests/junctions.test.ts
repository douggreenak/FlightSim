import { describe, expect, it } from 'vitest';
import { finerEnds, frameOf, holdDistance, holdPoints, joinEnds, joinToPaths, type RunwayRect } from '../src/terrain/junctions';
import airports from '../public/data/airports.json';
import aeroway from '../public/data/aeroway.json';

const M = 111320;
/** A runway 1000 m long running due north, 30 m wide, with its start at the origin. */
const runway: RunwayRect = { name: '18/36', a: [64, -148], b: [64 + 1000 / M, -148], widthM: 30 };
const east = (m: number) => m / (M * Math.cos((64 * Math.PI) / 180));
/** A point m metres east and n metres north of the runway's start. */
const at = (e: number, n: number): [number, number] => [64 + n / M, -148 + east(e)];

describe('taxiway junctions', () => {
  it('measures a point along and across its runway', () => {
    const [m, x] = frameOf(runway).of(at(10, 400));
    expect(m).toBeCloseTo(400, 0);
    expect(Math.abs(x)).toBeCloseTo(10, 0);
  });

  it('runs a taxiway that stops short on to the runway edge', () => {
    const { path, meets } = joinEnds([at(120, 500), at(40, 500), at(25, 500)], [runway]);
    expect(meets).toEqual([false, true]);
    const [, x] = frameOf(runway).of(path[2]);
    expect(Math.abs(x)).toBeCloseTo(15, 0);
  });

  it('leaves a taxiway that points elsewhere, or is too far off, alone', () => {
    expect(joinEnds([at(120, 500), at(100, 500)], [runway]).meets).toEqual([false, false]);
    expect(joinEnds([at(120, 500), at(60, 800)], [runway]).meets).toEqual([false, false]);
    expect(joinEnds([at(120, 500), at(100, 500)], [runway]).path[1]).toEqual(at(100, 500));
  });

  it('knows an end that already lies on the runway', () => {
    expect(joinEnds([at(120, 500), at(5, 500)], [runway]).meets).toEqual([false, true]);
  });

  it('puts the hold short line clear of the runway on the side it comes from', () => {
    const holds = holdPoints([at(150, 500), at(0, 500)], [runway]);
    expect(holds).toHaveLength(1);
    const [m, x] = frameOf(runway).of(holds[0].at);
    expect(m).toBeCloseTo(500, 0);
    expect(Math.abs(x)).toBeGreaterThanOrEqual(holdDistance(30) - 0.5);
    expect(Math.abs(x)).toBeLessThan(holdDistance(30) + 3);
    expect(holds[0].runway).toBe('18/36');
    // It points at the runway.
    expect(Math.abs(holds[0].toward[0])).toBeGreaterThan(0.99);
    expect(Math.sign(holds[0].toward[0])).toBe(-1);
  });

  it('holds on both sides of a taxiway that crosses', () => {
    const holds = holdPoints([at(150, 500), at(-150, 500)], [runway]);
    expect(holds).toHaveLength(2);
    expect(Math.sign(holds[0].toward[0])).not.toBe(Math.sign(holds[1].toward[0]));
  });

  it('puts none on a taxiway that keeps its distance', () => {
    expect(holdPoints([at(80, 100), at(80, 900)], [runway])).toHaveLength(0);
  });

  it('adds points near a joined end only', () => {
    const path: [number, number][] = [at(200, 500), at(0, 500)];
    expect(finerEnds(path, [false, false])).toHaveLength(2);
    const fine = finerEnds(path, [false, true]);
    expect(fine.length).toBeGreaterThan(4);
    expect(fine[0]).toEqual(path[0]);
    expect(fine[fine.length - 1]).toEqual(path[1]);
  });
});

describe('the real maps', () => {
  const rects: RunwayRect[] = (airports.airports as { id: string; runways: { id: string; widthFt: number; ends: { id: string; lat: number; lon: number }[] }[] }[]).filter(a => a.id === 'FAI').flatMap(a => a.runways)
    .filter(r => !r.ends[0].id.endsWith('W'))
    .map(r => ({ name: r.id, a: [r.ends[0].lat, r.ends[0].lon], b: [r.ends[1].lat, r.ends[1].lon], widthM: r.widthFt * 0.3048 }));
  const near = (aeroway.taxiways as [number, [number, number][]][]).filter(([, p]) => Math.abs(p[0][0] - 64.81) < 0.05 && Math.abs(p[0][1] + 147.86) < 0.1);

  it('finds the places where Fairbanks taxiways meet its runways', () => {
    const holds = near.flatMap(([, p]) => holdPoints(p, rects));
    expect(holds.length).toBeGreaterThan(5);
  });

  it('never extends a taxiway more than the reach', () => {
    for (const [, p] of near) {
      const { path } = joinEnds(p, rects, 45);
      for (const i of [0, path.length - 1]) expect(Math.hypot((path[i][0] - p[i][0]) * M, (path[i][1] - p[i][1]) * M * 0.43)).toBeLessThan(46);
    }
  });
});

describe('taxiway to taxiway', () => {
  const M = 111320, k = M * Math.cos((64.8 * Math.PI) / 180);
  const at = (east: number, north: number): [number, number] => [64.8 + north / M, -147.8 + east / k];
  const east = (p: [number, number], q: [number, number]) => (q[1] - p[1]) * k;

  it('runs an end that stops short on to the taxiway it is heading for', () => {
    const across: [number, number][] = [at(-100, 0), at(100, 0)];
    const stub: [number, number][] = [at(0, 80), at(0, 12)];
    const { path, meets } = joinToPaths(stub, [across]);
    expect(meets).toEqual([false, true]);
    expect(Math.abs((path[1][0] - 64.8) * M)).toBeLessThan(0.1);
    expect(Math.abs(east(path[0], at(0, 80)))).toBeLessThan(0.01);
  });

  it('leaves alone an end that points away, or is too far off', () => {
    const across: [number, number][] = [at(-100, 0), at(100, 0)];
    // The far end of this stub points away from the other taxiway.
    expect(joinToPaths([at(0, 12), at(0, 80)], [across]).meets[1]).toBe(false);
    expect(joinToPaths([at(0, 120), at(0, 60)], [across]).meets).toEqual([false, false]);
  });

  it('knows an end already on another taxiway, and does not move it', () => {
    const across: [number, number][] = [at(-100, 0), at(100, 0)];
    const stub: [number, number][] = [at(0, 80), at(0, 0.5)];
    const { path, meets } = joinToPaths(stub, [across]);
    expect(meets[1]).toBe(true);
    expect(path[1]).toEqual(stub[1]);
  });
});
