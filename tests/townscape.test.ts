import { describe, expect, it } from 'vitest';
import buildings from '../public/data/buildings.json';
import anchorage from '../public/data/buildings-anc.json';
import water from '../public/data/water.json';
import { regionsWanted } from '../src/terrain/regions';
import { ROAD_LEVEL, roadStrokes } from '../src/terrain/water';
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
    expect(list.length).toBeGreaterThan(40000);
    expect(list.every(b => b[0] > 61.04 && b[0] < 61.31 && b[1] > -150.11 && b[1] < -149.69 && b[2] > 0 && b[3] > 0 && b[5] > 0 && b[5] <= 60)).toBe(true);
  });
  it('is fetched only when the aircraft comes near, and only once', () => {
    const none = new Set<string>();
    expect(regionsWanted({ lat: 64.82, lon: -147.86 }, none)).toEqual([]);
    expect(regionsWanted({ lat: 61.2, lon: -149.9 }, none)).toEqual(['data/buildings-anc.json']);
    expect(regionsWanted({ lat: 61.2, lon: -149.9 }, new Set(['data/buildings-anc.json']))).toEqual([]);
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
