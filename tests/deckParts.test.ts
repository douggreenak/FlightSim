import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { YOKE_PIVOT, liftDecal, windowSeals, yokeGeometry } from '../src/deckParts';

describe('737 flight deck parts', () => {
  it('builds a control wheel of the model\'s size about its hub, with colour and smooth normals', () => {
    const g = yokeGeometry();
    g.computeBoundingBox();
    const box = g.boundingBox!;
    expect(box.max.x - box.min.x).toBeGreaterThan(0.33);
    expect(box.max.x - box.min.x).toBeLessThan(0.42);
    expect(box.max.y - box.min.y).toBeGreaterThan(0.1);
    expect(box.max.y - box.min.y).toBeLessThan(0.22);
    // Symmetric about the hub, and the grips reach toward the pilot (+z).
    expect(box.min.x + box.max.x).toBeCloseTo(0, 2);
    expect(box.max.z).toBeGreaterThan(0.05);
    expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count);
    expect(g.getAttribute('normal').count).toBe(g.getAttribute('position').count);
    // A wheel is a few thousand triangles at most (the model's was 1000).
    expect(g.getAttribute('position').count / 3).toBeLessThan(6000);
    expect(YOKE_PIVOT.y).toBeLessThan(0);
  });

  it('seals only the outline of a pane, on the cabin side', () => {
    // A square pane of two triangles in the plane z = -0.5, cabin toward +z.
    const pane = new THREE.BufferGeometry();
    pane.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.5, 1, 0, -0.5, 1, 1, -0.5, 0, 0, -0.5, 1, 1, -0.5, 0, 1, -0.5], 3));
    const seals = windowSeals([pane], new THREE.Vector3(0.5, 0.5, 1))!;
    expect(seals).not.toBeNull();
    const p = seals.getAttribute('position');
    // Four outline edges, four profile bands of two triangles each.
    expect(p.count / 3).toBe(4 * 4 * 2);
    let top = -Infinity, low = Infinity;
    for (let i = 0; i < p.count; i++) { top = Math.max(top, p.getZ(i)); low = Math.min(low, p.getZ(i)); }
    // The bead stands toward the cabin (greater z), less than a centimetre proud.
    expect(top).toBeGreaterThan(-0.5 + 0.007);
    expect(top).toBeLessThan(-0.5 + 0.01);
    expect(low).toBeGreaterThanOrEqual(-0.5 - 1e-6);
    // It spreads outward beyond the pane's own edge.
    let reach = 0;
    for (let i = 0; i < p.count; i++) reach = Math.max(reach, -p.getX(i), p.getX(i) - 1);
    expect(reach).toBeCloseTo(0.026, 3);
  });

  it('lifts a decal toward the eye whichever way its normals point', () => {
    const make = (nz: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, nz, 0, 0, nz, 0, 0, nz], 3));
      return g;
    };
    for (const nz of [1, -1]) {
      const g = liftDecal(make(nz), new THREE.Vector3(0, 0, 2), 0.001);
      expect(g.getAttribute('position').getZ(0)).toBeCloseTo(0.001, 6);
    }
  });
});

describe('flight deck light and shade', () => {
  it('keeps the yoke\'s lit colour free of the lamps\' hue', async () => {
    const { neutralLit, shadeCabin } = await import('../src/cabinShade');
    const m = new THREE.MeshStandardMaterial();
    shadeCabin(m, false);
    neutralLit(m);
    const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <alphatest_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <opaque_fragment>' };
    m.onBeforeCompile(shader as never, null as never);
    // The light that leaves the surface is reduced to its brightness before it is written.
    expect(shader.fragmentShader).toContain('float luma = dot(outgoingLight');
    expect(shader.fragmentShader.indexOf('float luma')).toBeLessThan(shader.fragmentShader.lastIndexOf('#include <opaque_fragment>'));
    expect(m.customProgramCacheKey()).toContain('neutral');
  });

  it('caps a plate\'s paint and dresses liner and seat only when asked', async () => {
    const { shadeCabin } = await import('../src/cabinShade');
    const compile = (finish: '' | 'liner' | 'seat', ceiling: number) => {
      const m = new THREE.MeshStandardMaterial();
      shadeCabin(m, false, false, 1, false, finish, ceiling);
      const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <alphatest_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <opaque_fragment>' };
      m.onBeforeCompile(shader as never, null as never);
      return { text: shader.fragmentShader, key: m.customProgramCacheKey() };
    };
    const plain = compile('', 0), plate = compile('', 0.3), liner = compile('liner', 0), seat = compile('seat', 0);
    expect(plain.text).not.toContain('plateTop');
    expect(plate.text).toContain('plateTop');
    expect(plate.text).toContain('0.300');
    expect(liner.text).toContain('groove');
    expect(seat.text).toContain('stitchLine');
    // Each variant compiles its own program.
    expect(new Set([plain.key, plate.key, liner.key, seat.key]).size).toBe(4);
  });
});
