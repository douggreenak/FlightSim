import { describe, expect, it } from 'vitest';
import data from '../public/data/roads.json';
import { decodeRoads, lampsAlong, ROAD_WIDTH_M } from '../src/terrain/roads';

describe('roads', () => {
  it('turns the steps back into positions', () => {
    const [road] = decodeRoads([[5, 6480000, -14770000, 100, -200]]);
    expect(road.rank).toBe(5);
    expect(road.points).toEqual([{ lat: 64.8, lon: -147.7 }, { lat: 64.801, lon: -147.702 }]);
  });
  it('spaces lamps along a road, orange only on the main ones', () => {
    const north = [{ lat: 64.8, lon: -147.7 }, { lat: 64.81, lon: -147.7 }]; // 1113 m
    const lamps = (rank: number) => [...lampsAlong([{ rank, points: north }]).values()].flat();
    expect(lamps(5).length / 3).toBe(10);
    expect(lamps(5)[2]).toBe(0);
    expect(lamps(0).length / 3).toBe(19);
    expect(lamps(0)[2]).toBe(1);
  });
  it('has roads through Fairbanks, each of a known width', () => {
    const roads = decodeRoads(data);
    expect(roads.every(r => r.points.length >= 2 && ROAD_WIDTH_M[r.rank] > 0)).toBe(true);
    expect(roads.filter(r => Math.abs(r.points[0].lat - 64.84) < 0.02 && Math.abs(r.points[0].lon + 147.72) < 0.05).length).toBeGreaterThan(100);
  });
});
