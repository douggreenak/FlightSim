import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { along, path } from '../src/terrain/traffic';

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
});
