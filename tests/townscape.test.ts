import { describe, expect, it } from 'vitest';
import buildings from '../public/data/buildings.json';
import anchorage from '../public/data/buildings-anc.json';
import water from '../public/data/water.json';
import { distanceNm } from '../src/nav/geo';
import { REGIONS, regionsWanted } from '../src/terrain/regions';
import { offsetLine, paintOrder, ROAD_LEVEL, roadStrokes } from '../src/terrain/water';
import { ROAD_WIDTH_M } from '../src/terrain/roads';
import { within } from '../src/terrain/polygons';

describe('buildings against the rivers', () => {
  it('leaves no large warehouse standing in the water', () => {
    // Every body of water is one ring, or one ring with islands cut out of it.
    const wet = water.map(rings => within(rings.map(r => Array.from({ length: r.length / 2 }, (_, i) => [r[i * 2], r[i * 2 + 1]] as [number, number]))));
    const big = (buildings as number[][]).filter(b => b[2] * b[3] > 1500);
    expect(big.length).toBeGreaterThan(100);
    const share = (b: number[]) => {
      const [lat, lon, w, d, angle] = b, a = (angle * Math.PI) / 180, k = 111320 * Math.cos((lat * Math.PI) / 180);
      let inside = 0, total = 0;
      for (let i = -3; i <= 3; i++) {
        for (let j = -3; j <= 3; j++) {
          const u = (i / 3) * (w / 2) * 0.98, v = (j / 3) * (d / 2) * 0.98;
          const at = [lat + (u * Math.sin(a) + v * Math.cos(a)) / 111320, lon + (u * Math.cos(a) - v * Math.sin(a)) / k];
          total++;
          if (wet.some(inWater => inWater(at[0], at[1]))) inside++;
        }
      }
      return inside / total;
    };
    const worst = big.map(share).reduce((a, b) => Math.max(a, b), 0);
    expect(worst).toBeLessThan(0.12);
  });
});

describe('Anchorage', () => {
  it('has its buildings in a file of their own, over the city and nowhere else', () => {
    const list = anchorage as number[][];
    expect(list.length).toBeGreaterThan(80000);
    expect(list.every(b => b[0] > 61.04 && b[0] < 61.46 && b[1] > -150.11 && b[1] < -149.39 && b[2] > 0 && b[3] > 0 && b[5] > 0 && b[5] <= 90)).toBe(true);
    // Measured heights from the lidar: the downtown towers are there, not the old 60 m cap.
    expect(Math.max(...list.map(b => b[5]))).toBeGreaterThan(70);
    expect(list.filter(b => b[5] >= 20).length).toBeGreaterThan(30);
  });
  it('has the Fairbanks file over Fairbanks, with more buildings than the old outlines and room to grow', () => {
    const list = buildings as number[][];
    expect(list.length).toBeGreaterThan(30000);
    expect(list.every(b => b[0] > 64.54 && b[0] < 64.96 && b[1] > -148.31 && b[1] < -146.89 && b[5] >= 3 && b[5] <= 90 && b.length === 6)).toBe(true);
  });
  it('keeps every region file small, in the six-field format, within its own radius, and the whole under 12 MB', async () => {
    const { readFileSync, statSync } = await import('node:fs');
    let bytes = statSync('public/data/buildings.json').size;
    for (const r of REGIONS.filter(r => r.kind === 'buildings')) {
      bytes += statSync('public/' + r.file).size;
      const list = JSON.parse(readFileSync('public/' + r.file, 'utf8')) as number[][];
      expect(list.length, r.file).toBeGreaterThan(50);
      for (const b of list) {
        expect(b.length).toBe(6);
        expect(distanceNm(r.centre, { lat: b[0], lon: b[1] })).toBeLessThan(r.nm);
        expect(b[5]).toBeLessThanOrEqual(90);
      }
    }
    expect(bytes).toBeLessThan(12e6);
  });
  it('has no region files that overlap, so no building is drawn twice', () => {
    const seen = new Set<string>();
    for (const list of [buildings, anchorage] as number[][][]) {
      for (const b of list) {
        const key = `${b[0]},${b[1]}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });
  it('is fetched only when the aircraft comes near, and only once', () => {
    const none = new Set<string>();
    const roads = ['data/roads-more.json'];
    expect(regionsWanted({ lat: 64.82, lon: -147.86 }, none)).toEqual(['data/roads-more.json', 'data/roads-fai.json']);
    expect(regionsWanted({ lat: 61.2, lon: -149.9 }, none)).toEqual(['data/buildings-anc.json', 'data/roads-more.json', 'data/roads-anc.json']);
    expect(regionsWanted({ lat: 61.2, lon: -149.9 }, new Set(['data/buildings-anc.json', 'data/roads-more.json', 'data/roads-anc.json']))).toEqual([]);
    expect(regionsWanted({ lat: 61.58, lon: -149.45 }, new Set(['data/buildings-anc.json', ...roads, 'data/roads-anc.json']))).toEqual(['data/buildings-matsu.json']);
    expect(regionsWanted({ lat: 63.73, lon: -148.96 }, new Set(roads))).toEqual(['data/buildings-healy.json']);
  });
});

describe('painted roads', () => {
  it('are plain asphalt far off and on side streets', () => {
    expect(roadStrokes(0, 14, 2).map(s => s.level)).toEqual([ROAD_LEVEL.asphalt]);
    expect(roadStrokes(5, 15, 0.5).map(s => s.level)).toEqual([ROAD_LEVEL.asphalt]);
  });
  it('get shoulders, edge lines and a dashed centre line on main roads close to', () => {
    const strokes = roadStrokes(3, 15, 0.5);
    expect(strokes.map(s => s.level)).toEqual([ROAD_LEVEL.shoulder, ROAD_LEVEL.edge, ROAD_LEVEL.asphalt, ROAD_LEVEL.centre]);
    expect(strokes[0].width).toBeGreaterThan(ROAD_WIDTH_M[3]);
    expect(strokes[1].width).toBe(ROAD_WIDTH_M[3]);
    expect(strokes[2].width).toBeLessThan(ROAD_WIDTH_M[3]);
    expect(strokes[3].dash).toEqual([3, 9]);
    // Widest first, or a later stroke would paint over an earlier one.
    expect(strokes.slice(0, 3).map(s => s.width)).toEqual([...strokes.slice(0, 3).map(s => s.width)].sort((a, b) => b - a));
  });
  it('keep the centre line solid on trunk roads and leave a motorway to its edge lines', () => {
    expect(roadStrokes(1, 15, 0.5).at(-1)).toMatchObject({ level: ROAD_LEVEL.centre, dash: undefined });
    expect(roadStrokes(0, 15, 0.5).some(s => s.level === ROAD_LEVEL.centre)).toBe(false);
  });
});

describe('divided roads', () => {
  it('get white dashes between the lanes and a solid yellow left edge, and no centre line', () => {
    const strokes = roadStrokes(2, 15, 0.5, false, true);
    expect(strokes.some(s => s.level === ROAD_LEVEL.centre && !s.dash && (s.offset ?? 0) > 0)).toBe(true);
    const dashed = strokes.filter(s => s.dash);
    expect(dashed.length).toBe(1);
    expect(dashed[0]).toMatchObject({ level: ROAD_LEVEL.edge, offset: 0 });
    // The yellow line lies inside the left edge of the carriageway, not over its middle.
    const yellow = strokes.find(s => s.level === ROAD_LEVEL.centre)!;
    expect(yellow.offset!).toBeGreaterThan(ROAD_WIDTH_M[2] / 2 - 1.5);
    expect(yellow.offset!).toBeLessThan(ROAD_WIDTH_M[2] / 2);
  });
  it('get two dashed lines on a wide motorway carriageway', () => {
    const strokes = roadStrokes(0, 15, 0.5, false, true);
    expect(strokes.filter(s => s.dash).map(s => s.offset)).toEqual([-ROAD_WIDTH_M[0] / 6, ROAD_WIDTH_M[0] / 6]);
  });
  it('change nothing far off or on a track', () => {
    expect(roadStrokes(2, 14, 2, false, true).map(s => s.level)).toEqual([ROAD_LEVEL.asphalt]);
    expect(roadStrokes(7, 15, 0.5, true, true)).toEqual([{ width: 3.5, level: ROAD_LEVEL.track }]);
  });
  it('move a line sideways to its left, corners along the mean normal', () => {
    // East-west, drawn east: left is north, which is up the picture (smaller y).
    expect(offsetLine([0, 0, 10, 0], 2)).toEqual([0, -2, 10, -2]);
    const bent = offsetLine([0, 0, 10, 0, 10, 10], 2);
    expect(bent[0]).toBeCloseTo(0);
    expect(bent[1]).toBeCloseTo(-2);
    // A right turn: the left side is the outside of the corner, so it moves out to (12, -2), and the end lies east of its line.
    expect(bent[2]).toBeCloseTo(12);
    expect(bent[3]).toBeCloseTo(-2);
    expect(bent.slice(4)).toEqual([12, 10]);
  });
});

describe('gravel roads and tracks', () => {
  it('are painted as gravel, with no lines, whatever their class', () => {
    expect(roadStrokes(2, 15, 0.5, true).map(s => s.level)).toEqual([ROAD_LEVEL.gravel]);
    expect(roadStrokes(5, 14, 2, true).map(s => s.level)).toEqual([ROAD_LEVEL.gravel]);
    expect(roadStrokes(6, 15, 0.5, true)[0].width).toBeLessThan(ROAD_WIDTH_M[6]);
  });
  it('keep tracks faint and narrow, and a paved track plain asphalt', () => {
    expect(roadStrokes(7, 15, 0.5, true)).toEqual([{ width: 3.5, level: ROAD_LEVEL.track }]);
    expect(roadStrokes(7, 15, 0.5, false).map(s => s.level)).toEqual([ROAD_LEVEL.asphalt]);
  });
  it('keep the mask levels in order, so that paving lies over gravel over tracks', () => {
    const { shoulder, track, gravel, asphalt, edge, centre } = ROAD_LEVEL;
    expect([shoulder, track, gravel, asphalt, edge, centre]).toEqual([shoulder, track, gravel, asphalt, edge, centre].sort((a, b) => a - b));
  });
  it('are painted under the paved roads that cross them', () => {
    const at = [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }];
    const list = [{ rank: 2, points: at }, { rank: 5, unpaved: true, points: at }, { rank: 7, unpaved: true, points: at }, { rank: 4, points: at }, { rank: 2, unpaved: true, points: at }];
    expect(list.sort(paintOrder).map(r => `${r.rank}${r.unpaved ? 'g' : ''}`)).toEqual(['7g', '5g', '2g', '4', '2']);
  });
});
