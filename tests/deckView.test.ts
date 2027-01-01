import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { splitTriangles } from '../src/aircraft3d';
import { windowShades } from '../src/jetDecor';

/** A strip of two triangles standing in the x = `x` plane, from y 0 to 1. */
function wall(x: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x, 0, 0, x, 1, 0, x, 1, 1, x, 0, 0, x, 1, 1, x, 0, 1], 3));
  return g;
}

describe('the captain\'s own seat', () => {
  it('splits an indexed mesh into the triangles that pass the test (by their middle) and the rest', () => {
    const g = mergeIndexed([wall(-0.5), wall(0.5)]);
    const [left, right] = splitTriangles(g, x => x < 0);
    expect(left.length).toBe(6);
    expect(right.length).toBe(6);
    // Together they are every triangle once.
    expect([...left, ...right].sort()).toEqual([...(g.index!.array as Uint16Array)].sort());
  });
});

describe('window shades', () => {
  it('cuts a band off the top of each side pane, set in from the glass, and ignores the windscreen', () => {
    const shades = windowShades([wall(-1.1), wall(1.1), wall(0)], 0.4, 0.004)!;
    const at = shades.geometry.getAttribute('position');
    expect(at.count).toBeGreaterThan(0);
    for (let i = 0; i < at.count; i++) {
      expect(at.getY(i)).toBeGreaterThanOrEqual(0.6 - 1e-6);
      expect(Math.abs(at.getX(i))).toBeCloseTo(1.096, 3);
    }
  });
  it('makes nothing when there is no side window', () => {
    expect(windowShades([wall(0)])).toBeNull();
  });
});

function mergeIndexed(parts: THREE.BufferGeometry[]) {
  const pos: number[] = [], index: number[] = [];
  for (const p of parts) {
    const base = pos.length / 3, a = p.getAttribute('position');
    for (let i = 0; i < a.count; i++) pos.push(a.getX(i), a.getY(i), a.getZ(i));
    for (let i = 0; i < a.count; i++) index.push(base + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}
