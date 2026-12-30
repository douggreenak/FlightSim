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
});
