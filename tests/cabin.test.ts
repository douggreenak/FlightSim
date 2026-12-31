import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { dress, pieces } from '../src/cabin';
import { cast, strength } from '../src/aircraftShadow';

/** A floor quad fanned from one corner, with uneven baked shade, beside a separate wall triangle. */
function room() {
  const g = new THREE.BufferGeometry();
  const p = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, /* wall */ 5, 0, 0, 5, 1, 0, 6, 1, 0];
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute([0.1, 0.1, 0.1, 0.9, 0.9, 0.9, 0.5, 0.5, 0.5, 0.2, 0.2, 0.2, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(14).fill(0), 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6]);
  return g;
}

describe('cabin painting', () => {
  it('finds connected pieces', () => {
    const { list, of } = pieces(room());
    expect(list.map(l => l.tris).sort()).toEqual([1, 2]);
    expect(of[0]).toBe(of[1]);
    expect(of[2]).not.toBe(of[0]);
  });

  it('flattens a floor: level normals and one even shade, however the baked shade varies', () => {
    const out = dress(room(), ({ normal, piece }) => (piece.tris === 2 && normal.y > 0.5 ? { colour: '#ffffff', flat: 1, level: true } : undefined));
    const c = out.getAttribute('color'), n = out.getAttribute('normal');
    const floor = [0, 1, 2, 3, 4, 5].map(i => c.getX(i));
    expect(Math.max(...floor) - Math.min(...floor)).toBeLessThan(1e-6);
    for (let i = 0; i < 6; i++) expect(n.getY(i)).toBe(1);
    // The wall keeps what it had.
    expect(c.getX(6)).toBeCloseTo(0.6);
    expect(n.getZ(6)).toBe(1);
  });

  it('tints by colour and gives every corner its own texture coordinates', () => {
    const out = dress(room(), () => ({ colour: '#ff0000' }));
    const c = out.getAttribute('color');
    expect(c.getY(0)).toBe(0);
    expect(c.getX(0)).toBeGreaterThan(0);
    expect(out.getAttribute('uv').count).toBe(9);
    expect(out.index).toBeNull();
  });
});

describe('aircraft shadow', () => {
  it('lands points along the sun ray: higher parts fall further, and nothing below the ground moves', () => {
    const sun = { x: 0.5, y: 0.5, z: 0 };
    expect(cast(sun, 0, 2, 0, 0)).toEqual([-2, 0]);
    expect(cast(sun, 3, 0, 1, 0)).toEqual([3, 1]);
    expect(cast(sun, 3, -1, 1, 0)).toEqual([3, 1]);
  });

  it('fades with a low sun, thick cloud and height', () => {
    expect(strength(0.7, 0, 0)).toBe(1);
    expect(strength(0.02, 0, 0)).toBeLessThan(0.3);
    expect(strength(0.7, 0.9, 0)).toBe(0);
    expect(strength(0.7, 0, 3500)).toBe(0);
  });
});
