import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ribbon } from '../src/cessnaCabin';

describe('belt webbing ribbon', () => {
  const line = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));

  it('is as wide as asked, lies square to the face direction and runs along the curve', () => {
    const g = ribbon(line, new THREE.Vector3(0, 1, 0), 0.05, 4, 0.1);
    const at = g.getAttribute('position');
    expect(at.count).toBe(10);
    // Both edges of the first section are 0.05 apart, level, across x.
    expect(at.getX(1) - at.getX(0)).toBeCloseTo(0.05);
    expect(at.getY(1)).toBeCloseTo(at.getY(0));
    expect(at.getZ(8)).toBeCloseTo(-1);
    // The face looks along +y.
    expect(g.getAttribute('normal').getY(0)).toBeCloseTo(1);
  });

  it('repeats its texture along the length, once every `repeat` metres', () => {
    const uv = ribbon(line, new THREE.Vector3(0, 1, 0), 0.05, 4, 0.1).getAttribute('uv');
    expect(uv.getY(0)).toBeCloseTo(0);
    expect(uv.getY(8)).toBeCloseTo(10);
    expect(uv.getX(0)).toBe(0);
    expect(uv.getX(1)).toBe(1);
  });

  it('copes with a face direction along the curve', () => {
    const g = ribbon(line, new THREE.Vector3(0, 0, 1), 0.05, 2);
    for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
  });
});
