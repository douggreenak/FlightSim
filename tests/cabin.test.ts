import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { dress, dropInside, dropSlivers, pieces, splitByKind } from '../src/cabin';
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

describe('dropInside', () => {
  it('cuts out the triangles whose middle lies in a box, and keeps the others with all their attributes', () => {
    const g = room();
    // The floor fan is two triangles near x 0 to 1; the wall triangle is at x 5 to 6.
    const none = dropInside(g, [new THREE.Box3(new THREE.Vector3(20, 20, 20), new THREE.Vector3(21, 21, 21))]);
    expect(none).toBe(g);
    const out = dropInside(g, [new THREE.Box3(new THREE.Vector3(4, -1, -1), new THREE.Vector3(7, 2, 1))]);
    expect(out.getAttribute('position').count).toBe(6);
    expect(out.getAttribute('normal').count).toBe(6);
    for (let i = 0; i < 6; i++) expect(out.getAttribute('position').getX(i)).toBeLessThanOrEqual(1);
  });
});

describe('carpet creases', () => {
  it('treats a long thin triangle lying flat at floor height as carpet, level, whatever its vertex normals say', async () => {
    const { cabinLook } = await import('../src/aircraft3d');
    // A 0.76 m by 3 mm strip in the floor plane, its corner normals those of the wall it touches (pointing across the cabin).
    const g = new THREE.BufferGeometry();
    // (Repeated until it is part of a piece as big as the cabin lining: small pieces are seats and hardware.)
    g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 1001 }, () => [-0.409, -0.672, -0.55, 0.353, -0.672, -0.543, 0.353, -0.672, -0.539]).flat(), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 1001 }, () => [1, 0, 0, 1, 0, 0, 1, 0, 0]).flat(), 3));
    let kind: string | undefined;
    const out = dress(g, f => { const look = cabinLook(f); kind = look?.kind; return look; });
    expect(kind).toBe('carpet');
    // Its normals are turned up, so the carpet light falls on it like the rest of the floor.
    expect(out.getAttribute('normal').getY(0)).toBe(1);
    // And its picture runs across the strip's length (projected down the face, not along the wall normal it was given).
    const uv = out.getAttribute('uv');
    expect(Math.abs(uv.getX(1) - uv.getX(0))).toBeGreaterThan(1);
  });
});

describe('wall shading artefacts', () => {
  it('reads a corner baked with a channel at zero as the shade of its strongest channel', async () => {
    const { balancedShade } = await import('../src/cabin');
    expect(balancedShade(0.58, 0.58, 0)).toBeCloseTo(0.58);
    expect(balancedShade(0, 0.59, 0.59)).toBeCloseTo(0.59);
    expect(balancedShade(0.36, 0, 0.33)).toBeCloseTo(0.36);
    expect(balancedShade(0.7, 0.7, 0.7)).toBeCloseTo(0.7);
  });

  it('dresses a wall with an even shade and its own face normal turned toward the cabin', () => {
    // A wall triangle at x = -0.48 whose vertex normals are those of the corners it touches (down, across, forward), with split colours.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.48, 0, 0, -0.48, 0.1, 0, -0.48, 0, 0.1], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, -1, 0, 1, 0, 0, 0, 0, -1], 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute([0.6, 0.6, 0, 0, 0.6, 0.6, 0.6, 0.6, 0.6], 3));
    const out = dress(g, () => ({ colour: '#ffffff', kind: 'vinyl', faceIn: [0, 0, 0.3] }), 0.2, { balance: true });
    const n = out.getAttribute('normal'), c = out.getAttribute('color');
    for (let i = 0; i < 3; i++) {
      expect(n.getX(i)).toBeCloseTo(1);
      expect(Math.abs(n.getY(i)) + Math.abs(n.getZ(i))).toBeLessThan(1e-6);
      expect(c.getX(i)).toBeCloseTo(0.6);
      expect(c.getY(i)).toBeCloseTo(0.6);
      expect(c.getZ(i)).toBeCloseTo(0.6);
    }
    // Without the option the colours and normals are the model's own.
    const plain = dress(g, () => ({ colour: '#ffffff', kind: 'vinyl' }), 0.2);
    expect(plain.getAttribute('color').getZ(0)).toBeCloseTo(0);
    expect(plain.getAttribute('normal').getY(0)).toBeCloseTo(-1);
  });
});

describe('screw heads in the Cessna cabin', () => {
  const facet = (tris: number, min: number[], max: number[]) => {
    const piece = { tris, min: new THREE.Vector3(...min), max: new THREE.Vector3(...max) };
    return { centre: piece.min.clone().add(piece.max).multiplyScalar(0.5), normal: new THREE.Vector3(1, 0, 0), plane: new THREE.Vector3(1, 0, 0), piece };
  };
  it('are bright steel, not the dark grey that read as black holes in the lining', async () => {
    const { hardwareLook } = await import('../src/aircraft3d');
    // The door frame's fasteners: 88 triangles, 5 mm by 15 mm by 15 mm, on the wall (x -0.477).
    expect(hardwareLook(facet(88, [-0.4795, -0.12, -0.142], [-0.4745, -0.105, -0.127]), 'body')?.kind).toBe('screw');
    // The panel's screws: 104 triangles, 10 mm by 10 mm by 7 mm.
    expect(hardwareLook(facet(104, [-0.438, 0.087, -0.358], [-0.428, 0.097, -0.351]), 'body')?.kind).toBe('screw');
  });
  it('leaves knobs, switches and levers as they were', async () => {
    const { hardwareLook } = await import('../src/aircraft3d');
    // A 384-triangle knob (26 mm by 26 mm by 12 mm) and a small switch of 16 triangles.
    expect(hardwareLook(facet(384, [-0.459, -0.26, -0.372], [-0.433, -0.234, -0.36]), 'body')?.kind).toBeUndefined();
    expect(hardwareLook(facet(16, [-0.421, -0.225, -0.382], [-0.406, -0.187, -0.358]), 'body')?.kind).toBeUndefined();
    expect(hardwareLook(facet(88, [-0.1, -0.2, -0.38], [-0.095, -0.185, -0.365]), 'anim13')?.colour).toBe('#b02424');
  });
});

describe('level floor faces', () => {
  it('turns a floor triangle wound face-down over, so that a double-sided material does not draw it from behind', () => {
    const g = new THREE.BufferGeometry();
    // Two floor triangles: (0,0,0) (1,0,0) (0,0,1) faces down by its winding ((1,0,0)x(0,0,1) = (0,-1,0)); the second is wound up.
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(6).fill([0, 1, 0]).flat(), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1], 3));
    const out = dress(g, () => ({ colour: '#ffffff', level: true, flat: 1, kind: 'carpet' }), 0.2);
    const at = out.getAttribute('position');
    const facing = (t: number) => {
      const p = (k: number) => new THREE.Vector3().fromBufferAttribute(at, t * 3 + k);
      return p(1).sub(p(0)).cross(p(2).sub(p(0))).y;
    };
    expect(facing(0)).toBeGreaterThan(0);
    expect(facing(1)).toBeGreaterThan(0);
    // The corners' other attributes went with them: the second corner of the first triangle is now the one that was third.
    expect(at.getZ(1)).toBeCloseTo(1);
    expect(out.getAttribute('uv').getX(1)).toBeCloseTo(0 / 0.2);
  });
});
