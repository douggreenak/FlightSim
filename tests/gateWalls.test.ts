import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { alongWall } from '../src/terrain/gates';

const p = (x: number, z: number) => new THREE.Vector3(x, 0, z);

describe('shared terminal walls', () => {
  it('knows a wall that lies along another', () => {
    expect(alongWall(p(0, 0), p(100, 0), p(10, 0.2), p(60, -0.3))).toBe(true);
    expect(alongWall(p(0, 0), p(100, 0), p(100, 0), p(0, 0))).toBe(true);
  });
  it('does not take a parallel wall set off by a few metres, a crossing wall, or one that runs on past the end', () => {
    expect(alongWall(p(0, 0), p(100, 0), p(10, 3), p(60, 3))).toBe(false);
    expect(alongWall(p(0, 0), p(100, 0), p(50, -20), p(50, 20))).toBe(false);
    expect(alongWall(p(0, 0), p(100, 0), p(50, 0), p(140, 0))).toBe(false);
  });
});
