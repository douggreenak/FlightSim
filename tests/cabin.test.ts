import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { dress, dropSlivers, pieces, splitByKind } from '../src/cabin';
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

describe('cabin surfaces', () => {
  const floorOrWall = ({ piece }: { piece: { tris: number } }) => ({ colour: '#ffffff', kind: piece.tris === 2 ? 'carpet' : 'vinyl' });

  it('splits a dressed mesh by what each triangle is made of, keeping every attribute', () => {
    const parts = splitByKind(dress(room(), floorOrWall));
    expect([...parts.keys()].sort()).toEqual(['carpet', 'vinyl']);
    expect(parts.get('carpet')!.getAttribute('position').count).toBe(6);
    expect(parts.get('vinyl')!.getAttribute('position').count).toBe(3);
    const wall = parts.get('vinyl')!;
    expect(wall.getAttribute('position').getX(0)).toBe(5);
    expect(wall.getAttribute('uv').count).toBe(3);
    expect(wall.getAttribute('color').count).toBe(3);
    expect(wall.getAttribute('across')).toBeDefined();
    expect(wall.getAttribute('kind')).toBeUndefined();
  });

  it('projects each kind at its own scale and says how far across its piece a corner lies', () => {
    const out = dress(room(), floorOrWall, { carpet: 0.5, vinyl: 2 });
    // The floor's second corner is at x = 1 with u = x / 0.5; the wall's is at x = 5, u = 5 / 2.
    expect(out.getAttribute('uv').getX(1)).toBeCloseTo(2);
    expect(out.getAttribute('uv').getX(6)).toBeCloseTo(2.5);
    const across = out.getAttribute('across');
    expect(across.getX(0)).toBeCloseTo(-1);
    expect(across.getX(1)).toBeCloseTo(1);
  });

  it('leaves a mesh with only one kind whole', () => {
    const parts = splitByKind(dress(room(), () => undefined));
    expect([...parts.keys()]).toEqual(['']);
    expect(parts.get('')!.getAttribute('position').count).toBe(9);
  });
});

describe('hairline triangles', () => {
  /** A broad quad and a one-metre line of a triangle with almost no width. */
  const withSliver = (indexed: boolean) => {
    const g = new THREE.BufferGeometry();
    const p = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, /* sliver */ 3, 0, 0, 4, 0, 0, 4, 0.0004, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(indexed ? p : [...p.slice(0, 9), ...p.slice(0, 3), ...p.slice(6, 12), ...p.slice(12)], 3));
    if (indexed) g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6]);
    return g;
  };

  it('drops long, almost-zero-width triangles and keeps real ones', () => {
    const out = dropSlivers(withSliver(true));
    expect(out.index!.count).toBe(6);
    expect(out.getAttribute('position').count).toBe(7);
  });

  it('works on a mesh without an index, and leaves a clean mesh alone', () => {
    const out = dropSlivers(withSliver(false));
    expect(out.getAttribute('position').count).toBe(6);
    const clean = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    expect(dropSlivers(clean)).toBe(clean);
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

describe('flight deck night lighting', () => {
  it('keeps the flood lights cool and dim, so that the lit panels lead', async () => {
    const { FLOOD_COLOUR, FLOOD_POWER } = await import('../src/cabinShade');
    const c = new THREE.Color(FLOOD_COLOUR);
    // Blue at least as strong as red: no sepia cast on the lining.
    expect(c.b).toBeGreaterThanOrEqual(c.r);
    expect(FLOOD_POWER).toBeLessThan(0.6);
  });

  it('turns the panel backlight down with the dimmer, but never to nothing', async () => {
    const { backlightAt } = await import('../src/cabinShade');
    expect(backlightAt(1)).toBeCloseTo(1, 6);
    expect(backlightAt(0)).toBeGreaterThan(0.3);
    expect(backlightAt(0)).toBeLessThan(backlightAt(0.5));
    expect(backlightAt(9)).toBe(backlightAt(1.5));
  });
});
