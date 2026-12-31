import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createWindscreen, panes } from '../src/windscreen';

/** A flat pane `w` by `h`, standing in the xy plane at depth `z`, from two triangles. */
function pane(x0: number, y0: number, w: number, h: number, z: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, z, x0 + w, y0, z, x0 + w, y0 + h, z, x0, y0, z, x0 + w, y0 + h, z, x0, y0 + h, z], 3));
  return g;
}

describe('windscreen depth', () => {
  it('writes logarithmic depth like the other materials, or terrain and cockpit parts hide the layer', () => {
    const { material } = createWindscreen();
    for (const chunk of ['common', 'logdepthbuf_pars_vertex', 'logdepthbuf_vertex']) expect(material.vertexShader).toContain(`#include <${chunk}>`);
    for (const chunk of ['common', 'logdepthbuf_pars_fragment', 'logdepthbuf_fragment']) expect(material.fragmentShader).toContain(`#include <${chunk}>`);
    // The vertex chunk comes after gl_Position is set, the fragment one first in main.
    expect(material.vertexShader.indexOf('logdepthbuf_vertex')).toBeGreaterThan(material.vertexShader.indexOf('gl_Position ='));
    expect(material.fragmentShader).toMatch(/void main\(\) \{\s*#include <logdepthbuf_fragment>/);
  });
});

describe('windscreen panes', () => {
  it('gives each pane flat coordinates in metres and 0 to 1 across it', () => {
    const g = panes(pane(-0.5, 0.1, 1, 0.4, -0.3));
    const p = g.getAttribute('pane'), e = g.getAttribute('edge');
    expect(p.count).toBe(6);
    expect([p.getX(0), p.getY(0)]).toEqual([-0.5, expect.closeTo(0.1, 5)]);
    expect([e.getX(0), e.getY(0)]).toEqual([0, 0]);
    expect([e.getX(2), e.getY(2)]).toEqual([1, 1]);
  });
  it('treats separate panes of one mesh on their own', () => {
    const a = pane(0, 0, 1, 0.5, 0), b = pane(3, 2, 0.4, 0.2, 0);
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute([...a.getAttribute('position').array, ...b.getAttribute('position').array], 3));
    const e = panes(merged).getAttribute('edge');
    // Each pane's own corner is 0,0 and its far corner 1,1, wherever it sits in the cockpit.
    expect([e.getX(0), e.getY(0), e.getX(6), e.getY(6)]).toEqual([0, 0, 0, 0]);
    expect([e.getX(8), e.getY(8)]).toEqual([1, 1]);
  });
  it('is drawn whenever it is on (clean glass has a tint and a sheen), and never when it is off', () => {
    const layer = createWindscreen();
    const view = { rain: 0, snow: 0, ice: 0, dirt: 0, sun: new THREE.Vector3(0, 1, 0), glare: 0, light: 1, kts: 0 };
    layer.update(view);
    expect(layer.group.visible).toBe(true);
    layer.update({ ...view, rain: 0.5 });
    expect(layer.group.visible).toBe(true);
    layer.enable(false);
    layer.update({ ...view, rain: 0.5 });
    expect(layer.group.visible).toBe(false);
    layer.enable(true);
    layer.update({ ...view, glare: 0.8 });
    expect(layer.group.visible).toBe(true);
  });
});
