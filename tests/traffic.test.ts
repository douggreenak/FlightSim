import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CAR_COLOURS, along, carScale, emphasis, laneOf, oneWay, parkedScale, path, thickness } from '../src/terrain/traffic';

describe('traffic', () => {
  // North 100 m (negative z), then east 100 m.
  const road = path([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -100), new THREE.Vector3(100, 0, -100)]);
  const at = new THREE.Vector3(), heading = new THREE.Vector3();
  it('knows how long the road is', () => expect(road.length).toBeCloseTo(200));
  it('keeps to the right going either way', () => {
    along(road, 50, 1, 2, at, heading);
    expect([at.x, at.z]).toEqual([2, -50]); // Northbound drives on the east side.
    along(road, 50, -1, 2, at, heading);
    expect([at.x, at.z]).toEqual([-2, -50]);
  });
  it('follows the bend', () => {
    along(road, 150, 1, 0, at, heading);
    expect([at.x, at.z]).toEqual([50, -100]);
    expect(heading.x).toBeCloseTo(1);
  });
  it('swings round a corner instead of snapping', () => {
    along(road, 95, 1, 0, at, heading); // Just before the bend, still nearly north.
    const before = heading.clone();
    along(road, 105, 1, 0, at, heading); // Just after it, nearly east.
    expect(before.z).toBeLessThan(-0.7);
    expect(before.x).toBeGreaterThan(0.1);
    expect(heading.x).toBeGreaterThan(0.7);
    expect(heading.z).toBeLessThan(-0.1);
    along(road, 50, 1, 0, at, heading); // Straight in the middle of a piece of road.
    expect([heading.x, heading.z]).toEqual([0, -1]);
  });
  it('reports the slope in the direction of travel', () => {
    const hill = path([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, -100)]);
    expect(along(hill, 50, 1, 0, at, heading)).toBeCloseTo(0.1);
    expect(along(hill, 50, -1, 0, at, heading)).toBeCloseTo(-0.1);
  });
  it('sends one-way cars only the way the road is drawn, in one of two lanes either side of the dashed line', () => {
    const lanes = new Set<number>();
    for (let roll = 0; roll < 1; roll += 0.05) {
      const car = laneOf(true, 18, roll);
      expect(car.direction).toBe(1);
      expect(Math.abs(car.lane)).toBe(18 / 4);
      lanes.add(car.lane);
    }
    expect([...lanes].sort((a, b) => a - b)).toEqual([-18 / 4, 18 / 4]);
  });
  it('sends cars both ways along other roads, a quarter of the width to the right', () => {
    expect(laneOf(false, 7, 0.2)).toEqual({ direction: 1, lane: 7 * 0.25 });
    expect(laneOf(false, 7, 0.8)).toEqual({ direction: -1, lane: 7 * 0.25 });
  });
  describe('divided roads', () => {
    // Two carriageways 20 m apart, 300 m long: the one drawn north (x = +10) lies east of the other, drawn south (x = -10).
    const north = [[10, 0], [10, -300]] as [number, number][], south = [[-10, -300], [-10, 0]] as [number, number][];
    it('finds both carriageways of a divided road: each has the other on its left', () => {
      // Northbound traffic keeps right, so the northbound carriageway is east and the southbound one west.
      expect(oneWay([{ rank: 2, xz: north }, { rank: 2, xz: south }])).toEqual([true, true]);
    });
    it('leaves a lone road, a pair of different rank, and a pair too far apart as two-way', () => {
      expect(oneWay([{ rank: 2, xz: north }])).toEqual([false]);
      expect(oneWay([{ rank: 2, xz: north }, { rank: 3, xz: south }])).toEqual([false, false]);
      expect(oneWay([{ rank: 2, xz: north }, { rank: 2, xz: south.map(([x, z]) => [x - 60, z] as [number, number]) }])).toEqual([false, false]);
    });
    it('does not take a parallel road running the same way, or a pair drawn for left-hand traffic, for a divided road', () => {
      expect(oneWay([{ rank: 2, xz: north }, { rank: 2, xz: [[-10, 0], [-10, -300]] }])).toEqual([false, false]);
      // Each has the other on its right, which is how left-hand traffic would be drawn: not trusted here.
      expect(oneWay([{ rank: 2, xz: [[-10, 0], [-10, -300]] }, { rank: 2, xz: [[10, -300], [10, 0]] }])).toEqual([false, false]);
    });
    it('always treats a motorway as one-way, and never a residential street', () => {
      expect(oneWay([{ rank: 0, xz: north }])).toEqual([true]);
      expect(oneWay([{ rank: 5, xz: north }, { rank: 5, xz: south }])).toEqual([false, false]);
    });
  });
});

describe('car colours', () => {
  /** How far a colour is from grey, 0 to 1, in the colours as written (sRGB). */
  const chroma = (c: THREE.Color) => { const [r, g, b] = c.clone().convertLinearToSRGB().toArray(); return Math.max(r, g, b) - Math.min(r, g, b); };
  it('are mostly white, silver, grey and black, with only a few muted colours', () => {
    expect(CAR_COLOURS.filter(c => chroma(c) < 0.08).length / CAR_COLOURS.length).toBeGreaterThan(0.6);
    // None is a saturated primary.
    for (const c of CAR_COLOURS) expect(chroma(c)).toBeLessThan(0.3);
  });
});

describe('cars at height', () => {
  it('leaves cars alone on the ground and below 60 m, and grows them smoothly to full size by 350 m', () => {
    expect(emphasis(0)).toBe(0);
    expect(emphasis(60)).toBe(0);
    expect(emphasis(350)).toBe(1);
    expect(emphasis(3000)).toBe(1);
    let last = 0;
    for (let h = 60; h <= 360; h += 10) { expect(emphasis(h)).toBeGreaterThanOrEqual(last); last = emphasis(h); }
    expect(emphasis(300)).toBeGreaterThan(0.9);
    expect(emphasis(1000 * 0.3048)).toBeGreaterThan(0.85); // still grown at 1000 ft
  });
  it('draws them longer and wider, and thickens traffic in steps', () => {
    expect(carScale(0)).toEqual([1, 1, 1]);
    const [w, h, l] = carScale(1);
    expect(l).toBeGreaterThan(w);
    expect(w).toBeGreaterThan(1);
    expect(h).toBeGreaterThan(1);
    expect(thickness(0)).toBe(1);
    expect(thickness(1)).toBeCloseTo(2.2);
    expect(new Set([0, 0.1, 0.2, 0.3, 0.5, 0.9].map(thickness)).size).toBeLessThan(6);
  });
  it('grows parked cars less than driven ones so that each stays in its bay', () => {
    expect(parkedScale(0)).toEqual([1, 1, 1]);
    const [w, , l] = parkedScale(1), [dw, , dl] = carScale(1);
    expect(w).toBeLessThan(dw);
    expect(l).toBeLessThan(dl);
    // A car 1.8 m wide in a bay 2.95 m across, 4.5 m long in a row 12 m from the next.
    expect(1.8 * w).toBeLessThan(2.95);
    expect(4.5 * l).toBeLessThan(12 * 0.7);
    expect(l).toBeGreaterThan(w);
  });
});
