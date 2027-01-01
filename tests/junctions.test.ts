import { describe, expect, it } from 'vitest';
import { crossRunwayCentre, crossingAt, leadOn, trackDirection, filletStops, filletWedges, filletWiden, joinTarget, finerEnds, frameOf, holdDistance, holdPoints, joinEnds, joinToPaths, roundCorners, type RunwayRect } from '../src/terrain/junctions';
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

describe('rounded fillets and corners', () => {
  it('widens a fillet along a circular arc, tangent at both ends', () => {
    expect(filletWiden(0, 24)).toBeCloseTo(24, 6);
    expect(filletWiden(24, 24)).toBe(0);
    expect(filletWiden(40, 24)).toBe(0);
    // Every point of the arc lies the radius from its centre (24 m out, 24 m along).
    for (const s of [2, 6, 12, 18]) expect(Math.hypot(24 - s, 24 - filletWiden(s, 24))).toBeCloseTo(24, 6);
    // Falls away monotonically.
    let last = Infinity;
    for (let s = 0; s <= 24; s += 1) { const w = filletWiden(s, 24); expect(w).toBeLessThanOrEqual(last); last = w; }
  });

  it('samples the arc in about eight even steps, steepest where it meets the pavement', () => {
    const stops = filletStops(24);
    expect(stops).toHaveLength(9);
    expect(stops[0]).toBeCloseTo(24, 6);
    expect(stops[8]).toBeCloseTo(0, 6);
    expect(stops.every((d, i) => i === 0 || d < stops[i - 1])).toBe(true);
    // Points are closest together near the tip, where the arc is steep.
    expect(stops[7] - stops[8]).toBeLessThan(stops[0] - stops[1]);
    expect(filletStops(14, 6)).toContain(20);
  });

  it('puts points at the given distances from a joined tip', () => {
    const path: [number, number][] = [at(200, 500), at(0, 500)];
    const fine = finerEnds(path, [false, true], 5, 25, filletStops(24));
    // Eight stops (the ninth is the tip, the path's own end).
    expect(fine).toHaveLength(2 + 8);
    const [, x] = frameOf(runway).of(fine[fine.length - 2]);
    expect(Math.abs(x)).toBeLessThan(2);
  });

  it('rounds the corners of an apron and keeps it inside its outline', () => {
    const sq: [number, number][] = [at(0, 0), at(100, 0), at(100, 100), at(0, 100), at(0, 0)];
    const out = roundCorners(sq, 10);
    expect(out.length).toBeGreaterThan(sq.length * 4);
    expect(out[out.length - 1]).toEqual(out[0]);
    // The sharp corner itself is gone, and no point falls outside the square.
    expect(out.some(p => Math.hypot(p[0] - sq[2][0], p[1] - sq[2][1]) < 1e-9)).toBe(false);
    for (const p of out) {
      expect(p[0]).toBeGreaterThanOrEqual(64 - 1e-9);
      expect(p[0]).toBeLessThanOrEqual(64 + 100 / M + 1e-9);
    }
    // Gentle bends are left alone.
    const gentle: [number, number][] = [at(0, 0), at(50, 2), at(100, 0), at(50, -80), at(0, 0)];
    expect(roundCorners(gentle, 10).length).toBeLessThan(gentle.length + 4 * 6 + 1);
  });

  it('finds the named taxiway a path ends on, and which way it runs on', () => {
    const across: [number, number][] = [at(-60, 300), at(-60, 700)];
    const hit = crossingAt(at(-60, 400), [{ path: across, name: 'A' }, { path: [at(0, 0), at(0, 50)] }]);
    expect(hit?.name).toBe('A');
    expect(hit?.ahead && hit?.behind).toBe(true);
    expect(hit?.dir[1]).toBeGreaterThan(0.99);
    // Near the end of the other taxiway it only runs one way.
    expect(crossingAt(at(-60, 305), [{ path: across, name: 'A' }])?.behind).toBe(false);
    // Unnamed or distant taxiways are no use to a sign.
    expect(crossingAt(at(-60, 400), [{ path: across }])).toBeNull();
    expect(crossingAt(at(0, 400), [{ path: across, name: 'A' }])).toBeNull();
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

  it('fills every Fairbanks junction with a small, finite fillet that keeps to its corner', () => {
    const paths = near.map(([, p]) => p);
    let found = 0;
    for (const p of paths) {
      const joined = joinEnds(p, rects), hooked = joinToPaths(joined.path, paths.filter(o => o !== p), 30, joined.meets);
      [0, 1].forEach(k => {
        if (!hooked.meets[k]) return;
        const tip = k ? hooked.path[hooked.path.length - 1] : hooked.path[0], inner = k ? hooked.path[hooked.path.length - 2] : hooked.path[1];
        const e = (tip[1] - inner[1]) * M * Math.cos((tip[0] * Math.PI) / 180), n = (tip[0] - inner[0]) * M, len = Math.hypot(e, n);
        if (!len) return;
        const heading: [number, number] = [e / len, n / len];
        const target = joinTarget(tip, heading, rects, paths.filter(o => o !== p));
        if (!target) return;
        for (const w of filletWedges(tip, heading, target.dir, target.edge, 8, joined.meets[k] ? 16 : 14)) {
          found++;
          expect(w.radius).toBeLessThanOrEqual(16.001);
          for (const q of w.outline) {
            expect(Number.isFinite(q[0]) && Number.isFinite(q[1])).toBe(true);
            const dist = Math.hypot((q[0] - tip[0]) * M, (q[1] - tip[1]) * M * Math.cos((tip[0] * Math.PI) / 180)); expect(dist).toBeLessThan(60);
          }
        }
      });
    }
    expect(found).toBeGreaterThan(20);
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

describe('splitAtRunways', () => {
  // A runway 1000 m long along a line of longitude, 30 m wide, its centre at latitude 64.8.
  const lon = -147.8, mlat = 111320, mlon = 111320 * Math.cos((64.8 * Math.PI) / 180);
  const rect = { name: '18/36', a: [64.8 + 500 / mlat, lon] as [number, number], b: [64.8 - 500 / mlat, lon] as [number, number], widthM: 30 };
  const east = (m: number): number => lon + m / mlon;
  it('cuts a taxiway drawn on into the runway back to its edge', async () => {
    const { splitAtRunways, frameOf } = await import('../src/terrain/junctions');
    const path: [number, number][] = [[64.8, east(120)], [64.8, east(60)], [64.8, east(0)]];
    const out = splitAtRunways(path, [rect]);
    expect(out.length).toBe(1);
    expect(out[0].length).toBe(3);
    const [, x] = frameOf(rect).of(out[0][2]);
    expect(Math.abs(x)).toBeGreaterThan(14);
    expect(Math.abs(x)).toBeLessThan(15.01);
    expect(out[0][0]).toEqual(path[0]);
  });
  it('leaves a path that stops short or never comes near alone', async () => {
    const { splitAtRunways } = await import('../src/terrain/junctions');
    const short: [number, number][] = [[64.8, east(120)], [64.8, east(40)]];
    expect(splitAtRunways(short, [rect])).toEqual([short]);
    expect(splitAtRunways(short, [])).toEqual([short]);
  });
  it('cuts a taxiway that crosses the runway into two, each ending at an edge, and drops the stretch on the runway', async () => {
    const { splitAtRunways, frameOf } = await import('../src/terrain/junctions');
    const path: [number, number][] = [[64.8, east(100)], [64.8, east(30)], [64.8, east(-30)], [64.8, east(-100)]];
    const out = splitAtRunways(path, [rect]);
    expect(out.length).toBe(2);
    const f = frameOf(rect);
    expect(Math.abs(f.of(out[0][out[0].length - 1])[1])).toBeGreaterThan(14);
    expect(Math.abs(f.of(out[1][0])[1])).toBeGreaterThan(14);
    // Nothing kept lies on the runway.
    for (const part of out) for (const p of part) expect(Math.abs(f.of(p)[1])).toBeGreaterThan(14);
  });
  it('cuts both ends of a path that starts and ends on the runway', async () => {
    const { splitAtRunways, frameOf } = await import('../src/terrain/junctions');
    const path: [number, number][] = [[64.8, east(0)], [64.8, east(60)], [64.803, east(60)], [64.803, east(0)]];
    const out = splitAtRunways(path, [rect]);
    expect(out.length).toBe(1);
    const f = frameOf(rect), part = out[0];
    expect(Math.abs(f.of(part[0])[1])).toBeGreaterThan(14);
    expect(Math.abs(f.of(part[part.length - 1])[1])).toBeGreaterThan(14);
  });
});

describe('lead-on lines', () => {
  const metresBetween = (a: [number, number], b: [number, number]): [number, number] => [(b[1] - a[1]) * M * Math.cos((64 * Math.PI) / 180), (b[0] - a[0]) * M];

  it('finds the runway direction under a taxiway end, and the nearest taxiway elsewhere', () => {
    const [e, n] = trackDirection(at(14, 500), [runway], [])!;
    expect(e).toBeCloseTo(0, 2);
    expect(n).toBeCloseTo(1, 2);
    const side = trackDirection(at(200, 0), [], [[at(150, 0), at(250, 0)]])!;
    expect(side[0]).toBeCloseTo(1, 2);
    expect(trackDirection(at(200, 30), [], [[at(150, 0), at(250, 0)]])).toBeNull();
  });

  it('finds where a taxiway heading at the runway crosses its centreline', () => {
    const corner = crossRunwayCentre(at(15, 500), [-0.8, 0.6], [runway])!;
    const [, x] = frameOf(runway).of(corner);
    expect(Math.abs(x)).toBeLessThan(0.1);
  });

  it('curves smoothly from the taxiway onto the other line, tangent to both', () => {
    const corner = at(0, 500), heading: [number, number] = [-1, 0], dir: [number, number] = [0, 1];
    const lead = leadOn(corner, heading, dir)!;
    expect(lead.leg).toBeGreaterThan(10);
    const pts = lead.points.map(p => metresBetween(corner, p));
    // It starts on the taxiway's line, behind the corner, and ends on the runway's line, ahead of it.
    expect(pts[0][1]).toBeCloseTo(0, 3);
    expect(pts[0][0]).toBeGreaterThan(0);
    const last = pts[pts.length - 1];
    expect(last[0]).toBeCloseTo(0, 3);
    expect(last[1]).toBeGreaterThan(0);
    // Its first step runs along the taxiway and its last along the runway.
    expect(Math.abs(pts[1][1] - pts[0][1])).toBeLessThan(Math.abs(pts[1][0] - pts[0][0]) * 0.5);
    const n = pts.length;
    expect(Math.abs(pts[n - 1][0] - pts[n - 2][0])).toBeLessThan(Math.abs(pts[n - 1][1] - pts[n - 2][1]) * 0.5);
    // The turn never cuts the corner tighter than the straight legs allow: it stays inside the legs' triangle.
    for (const [x, y] of pts) { expect(x).toBeGreaterThanOrEqual(-0.01); expect(y).toBeGreaterThanOrEqual(-0.01); }
  });

  it('leaves a line that is already straight alone, and bounds the legs of a hairpin', () => {
    expect(leadOn(at(0, 0), [0, 1], [0, 1])).toBeNull();
    expect(leadOn(at(0, 0), [1, 0], [-1, 0.05])!.leg).toBeLessThanOrEqual(45);
  });

  describe('join targets', () => {
    it('finds the runway edge nearest the side a taxiway comes from', () => {
      const tip = at(15, 500);
      const target = joinTarget(tip, [-1, 0], [runway], []);
      expect(target).not.toBeNull();
      // The runway runs north: its near edge is where the tip already is (distance 0 along the left-hand normal).
      expect(target!.dir[1]).toBeCloseTo(1, 3);
      expect(Math.abs(target!.edge)).toBeLessThan(0.2);
      // From the other side, the near edge is still the one the tip is on.
      const west = joinTarget(at(-15, 500), [1, 0], [runway], []);
      expect(Math.abs(west!.edge)).toBeLessThan(0.2);
    });

    it('takes the crossing taxiway\'s direction and puts its edge half a width from its centreline', () => {
      const cross = [at(-200, 500), at(200, 500)];
      const tip = at(0, 500);
      // A taxiway coming from the north (heading south) onto an east-west one.
      const target = joinTarget(tip, [0, -1], [], [cross], 8);
      expect(target).not.toBeNull();
      expect(Math.abs(target!.dir[0])).toBeCloseTo(1, 3);
      expect(Math.abs(target!.edge)).toBeCloseTo(8, 3);
    });

    it('returns nothing where the end touches neither', () => {
      expect(joinTarget(at(100, 100), [0, 1], [runway], [])).toBeNull();
    });
  });

  describe('fillet wedges', () => {
    // A taxiway 16 m wide coming from the east at 90 degrees and ending on the runway's east edge (15 m from its centreline).
    const tip = at(15, 500), heading: [number, number] = [-1, 0], dir: [number, number] = [0, 1];
    const f = frameOf(runway);

    it('fills a square corner on each side with an arc no wider than the taxiway', () => {
      const wedges = filletWedges(tip, heading, dir, 0, 8, 16);
      expect(wedges).toHaveLength(2);
      for (const w of wedges) {
        expect(w.radius).toBeCloseTo(16, 3);
        const pts = w.arc.map(p => f.of(p)).map(([m, x]) => [m, Math.abs(x)] as [number, number]);
        // The arc starts on the taxiway's edge 16 m back and ends on the runway's edge 16 m along it, and never leaves the corner.
        const [m0, x0] = pts[0], [m1, x1] = pts[pts.length - 1];
        expect(Math.abs(m0 - 500)).toBeCloseTo(8, 1);
        expect(x0).toBeCloseTo(31, 1);
        expect(x1).toBeCloseTo(15, 1);
        expect(Math.abs(m1 - 500)).toBeCloseTo(8 + 16, 1);
        for (const [m, x] of pts) {
          expect(x).toBeGreaterThanOrEqual(15 - 0.01);
          expect(x).toBeLessThanOrEqual(31 + 0.01);
          expect(Math.abs(m - 500)).toBeGreaterThanOrEqual(8 - 0.01);
        }
        // The outline starts at the corner itself, where the two edges meet.
        const [mc, xc] = f.of(w.outline[0]);
        expect(Math.abs(xc)).toBeCloseTo(15, 1);
        expect(Math.abs(mc - 500)).toBeCloseTo(8, 1);
      }
    });

    it('cuts the radius back on a sharp junction so that the wedge stays short', () => {
      // A taxiway joining at about 30 degrees to the runway: its acute side would need an arc 100 m long with the full radius.
      const a = (30 * Math.PI) / 180;
      const slim = filletWedges(tip, [-Math.sin(a), -Math.cos(a)], dir, 0, 8, 24, 28);
      expect(slim.length).toBeGreaterThan(0);
      for (const w of slim) {
        const [p, q] = [w.arc[0], w.outline[0]];
        const d = Math.hypot((p[0] - q[0]) * M, (p[1] - q[1]) * M * Math.cos((64 * Math.PI) / 180));
        expect(d).toBeLessThanOrEqual(28.01);
      }
      expect(Math.min(...slim.map(w => w.radius))).toBeLessThan(24);
    });

    it('leaves a taxiway that runs alongside the other pavement alone', () => {
      expect(filletWedges(tip, [0, 1], dir, 0, 8, 16)).toEqual([]);
    });
  });
});
