import { describe, expect, it } from 'vitest';
import data from '../public/data/roads.json';
import more from '../public/data/roads-more.json';
import fai from '../public/data/roads-fai.json';
import anc from '../public/data/roads-anc.json';
import { decodeLots, decodeRoads, lampsAlong, markDivided, roadWidth, ROAD_WIDTH_M, type Road } from '../src/terrain/roads';
import { inside, parkedCars } from '../src/terrain/parking';

describe('roads', () => {
  it('turns the steps back into positions', () => {
    const [road] = decodeRoads([[5, 6480000, -14770000, 100, -200]]);
    expect(road.rank).toBe(5);
    expect(road.points).toEqual([{ lat: 64.8, lon: -147.7 }, { lat: 64.801, lon: -147.702 }]);
  });
  it('lights every paved road of a town the same: one spacing, one colour', () => {
    const north = [{ lat: 64.8, lon: -147.7 }, { lat: 64.81, lon: -147.7 }]; // 1113 m
    const lamps = (rank: number) => [...lampsAlong([{ rank, points: north }]).values()].flat();
    for (const rank of [0, 2, 3, 4, 5]) {
      expect(lamps(rank).length / 3).toBe(19);
      expect(lamps(rank)[2]).toBe(1);
    }
  });
  it('finds the carriageways of a divided road by their geometry, in place', () => {
    const k = 111320 * Math.cos((64.85 * Math.PI) / 180);
    // Two roads of rank 2 running north and south 20 m apart: the northbound one drawn first is on the east.
    const line = (east: number, north: boolean) => {
      const pts = [0, 1, 2, 3].map(i => ({ lat: 64.85 + (north ? i : 3 - i) * 0.0009, lon: -147.7 + east / k }));
      return { rank: 2, points: pts } as Road;
    };
    const pair = [line(10, true), line(-10, false), { rank: 2, points: [{ lat: 64.86, lon: -147.6 }, { lat: 64.87, lon: -147.6 }] } as Road, { rank: 5, points: [{ lat: 64.85, lon: -147.7 }, { lat: 64.86, lon: -147.7 }] } as Road];
    markDivided(pair);
    expect(pair.map(r => !!r.divided)).toEqual([true, true, false, false]);
  });
  it('has roads through Fairbanks, each of a known width', () => {
    const roads = decodeRoads(data);
    expect(roads.every(r => r.points.length >= 2 && ROAD_WIDTH_M[r.rank] > 0)).toBe(true);
    expect(roads.filter(r => Math.abs(r.points[0].lat - 64.84) < 0.02 && Math.abs(r.points[0].lon + 147.72) < 0.05).length).toBeGreaterThan(100);
  });
  it('marks gravel in the code and leaves paving as it was', () => {
    const [paved, gravel] = decodeRoads([[3, 6480000, -14770000, 100, -200], [19, 6480000, -14770000, 100, -200]]);
    expect(paved.unpaved).toBeUndefined();
    expect(gravel).toMatchObject({ rank: 3, unpaved: true });
    expect(roadWidth(3, true)).toBeLessThan(roadWidth(3));
    expect(roadWidth(7, true)).toBe(ROAD_WIDTH_M[7]);
  });
  it('lights no gravel road, track or service road', () => {
    const north = [{ lat: 64.8, lon: -147.7 }, { lat: 64.81, lon: -147.7 }];
    expect(lampsAlong([{ rank: 5, unpaved: true, points: north }, { rank: 7, points: north }, { rank: 8, points: north }]).size).toBe(0);
  });
  it('has gravel among the main roads, and tracks and lanes in the lazy files', () => {
    const gravel = decodeRoads(data).filter(r => r.unpaved);
    expect(gravel.length).toBeGreaterThan(1000);
    expect(gravel.length).toBeLessThan(decodeRoads(data).length / 5);
    const rural = decodeRoads(more);
    expect(rural.filter(r => r.rank === 7).length).toBeGreaterThan(2000);
    expect(rural.filter(r => r.rank === 6).length).toBeGreaterThan(1000);
    expect(rural.every(r => r.points.length >= 2 && (r.rank === 6 || r.rank === 7))).toBe(true);
  });
  it('has each city\'s service roads and parking lots in a file of its own', () => {
    for (const [city, box] of [[fai, [64.5, 65, -148.4, -146.8]], [anc, [61, 61.35, -150.2, -149.6]]] as const) {
      const roads = decodeRoads(city.roads), lots = decodeLots(city.lots);
      expect(roads.length).toBeGreaterThan(1000);
      expect(roads.every(r => r.rank === 8)).toBe(true);
      expect(lots.length).toBeGreaterThan(300);
      expect(lots.every(l => l.ring.length >= 3 && l.ring.every(p => p.lat > box[0] && p.lat < box[1] && p.lon > box[2] && p.lon < box[3]))).toBe(true);
    }
  });
  it('keeps the new files to a few megabytes between them', () => {
    expect(JSON.stringify(more).length + JSON.stringify(fai).length + JSON.stringify(anc).length).toBeLessThan(2.5e6);
  });
});

describe('parked cars', () => {
  // A lot 60 m by 40 m.
  const lot: [number, number][] = [[0, 0], [60, 0], [60, 40], [0, 40]];
  it('knows what is inside a ring', () => {
    expect(inside(lot, 30, 20)).toBe(true);
    expect(inside(lot, 70, 20)).toBe(false);
  });
  it('fills a lot in rows about as full as asked, every car wholly inside', () => {
    const cars = parkedCars(lot, 0.5);
    expect(cars.length).toBeGreaterThan(15);
    expect(cars.length).toBeLessThan(60);
    expect(cars.every(c => inside(lot, c.x, c.z) && c.x > 1 && c.x < 59 && c.z > 1 && c.z < 39)).toBe(true);
    // Parked across the long side: north or south, not along it.
    expect(cars.every(c => Math.abs(Math.cos(c.angle)) < 0.1)).toBe(true);
  });
  it('fills the same lot the same way each time, and fuller when asked', () => {
    expect(parkedCars(lot, 0.5)).toEqual(parkedCars(lot, 0.5));
    expect(parkedCars(lot, 0.9).length).toBeGreaterThan(parkedCars(lot, 0.2).length);
  });
  it('keeps out of a lot too narrow for a car and stops at its limit', () => {
    expect(parkedCars([[0, 0], [60, 0], [60, 4], [0, 4]], 1)).toEqual([]);
    expect(parkedCars(lot, 1, 10).length).toBe(10);
  });
  it('keeps cars off a lot that is cut away at the corner', () => {
    const l: [number, number][] = [[0, 0], [60, 0], [60, 20], [30, 40], [0, 40]];
    expect(parkedCars(l, 1).every(c => inside(l, c.x, c.z))).toBe(true);
  });
});
