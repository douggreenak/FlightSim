import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { addSpoilerWells, footprintOk, panelFrame, panelPoint, wellParts } from '../src/spoilerWells';
import type { Step } from '../src/rig';

/** A flat panel 1.2 m wide and 0.6 m deep, 5 cm thick, hinged along its front edge. */
function slab(width = 1.2, depth = 0.6, thick = 0.05) {
  const g = new THREE.BufferGeometry();
  const top = [[0, 0, 0], [width, 0, 0], [width, 0, depth], [0, 0, depth]], v: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => v.push(...a, ...b, ...c, ...a, ...c, ...d);
  const bottom = top.map(([x, , z]) => [x, -thick, z]);
  quad(top[0], top[3], top[2], top[1]);
  quad(bottom[0], bottom[1], bottom[2], bottom[3]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  return g;
}

describe('spoiler panel frame', () => {
  it('finds the hinge, the chord and the thickness of a plain panel', () => {
    const f = panelFrame(slab(), new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0));
    expect(f.n.y).toBeCloseTo(1);
    expect(f.c.z).toBeCloseTo(1);
    expect(f.wRear).toBeCloseTo(0.6);
    expect(f.hMin).toBeCloseTo(-0.05);
    expect(f.front[1] - f.front[0]).toBeCloseTo(1.2);
    expect(footprintOk(f)).toBe(true);
  });
  it('does not care which way the model gives the hinge direction', () => {
    const f = panelFrame(slab(), new THREE.Vector3(1.2, 0, 0), new THREE.Vector3(-1, 0, 0));
    expect(f.c.z).toBeCloseTo(1);
    expect(f.n.y).toBeCloseTo(1);
    expect(panelPoint(f, 0.5, 0.5, 0).x).toBeCloseTo(0.6);
    expect(panelPoint(f, 0.5, 1, 0).z).toBeCloseTo(0.6);
  });
  it('builds a well whose floor lies between the panel and its greatest depth', () => {
    const f = panelFrame(slab(), new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0));
    const parts = wellParts(f, (x, y) => y - 0.05);
    const ys = parts.well.getAttribute('position');
    let min = Infinity;
    for (let i = 0; i < ys.count; i++) min = Math.min(min, ys.getY(i));
    expect(min).toBeLessThan(-0.05);
    expect(min).toBeGreaterThan(-0.2);
    expect(parts.well.getAttribute('position').count).toBeLessThan(1500);
    expect(parts.under.getAttribute('position').count).toBeLessThan(500);
    // The actuator is held by the panel above the floor it stands on.
    expect(parts.head.y).toBeGreaterThan(parts.foot.y);
  });
});

describe('the 737 model', () => {
  it('gives all twelve spoilers a sane footprint and a floor', async () => {
    const buffer = await readFile('public/models/max.glb');
    const gltf = await new GLTFLoader().parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer, '');
    let count = 0;
    for (const node of gltf.scene.children) {
      const steps = (node.userData.anim ?? []) as Step[];
      const move = steps.find(s => s.v.startsWith('controls/flight/spoiler-'));
      if (!move) continue;
      const f = panelFrame((node as THREE.Mesh).geometry, new THREE.Vector3(...move.p!), new THREE.Vector3(...move.a));
      expect(footprintOk(f), move.v).toBe(true);
      // The panel's front edge lies on its hinge.
      expect(f.wFront).toBe(0);
      expect(f.n.y).toBeGreaterThan(0.9);
      count++;
    }
    expect(count).toBe(12);
  });

  it('builds the wells quickly and moves the actuators with the panels', async () => {
    const buffer = await readFile('public/models/max.glb');
    const gltf = await new GLTFLoader().parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer, '');
    const before = gltf.scene.children.length;
    const began = performance.now();
    const wells = addSpoilerWells(gltf.scene, null);
    const took = performance.now() - began;
    expect(wells.panels).toBe(12);
    // Twelve undersides, three wells (each wing, and the panels at the roots) and twelve rods.
    expect(gltf.scene.children.length - before).toBeGreaterThanOrEqual(12 + 2);
    expect(took).toBeLessThan(3000);
    const rods: THREE.Mesh[] = [];
    gltf.scene.traverse(o => { if ((o as THREE.Mesh).isMesh && o.parent !== gltf.scene && o.parent?.name === 'spoiler-wells' && o.name !== 'spoiler-gaps' && o.name !== 'spoiler-bed') rods.push(o as THREE.Mesh); });
    expect(rods.length).toBe(12);
    // Each wing's wells carry the dark gap frames, with no normals (black, unlit).
    const gaps: THREE.Mesh[] = [];
    gltf.scene.traverse(o => { if (o.name === 'spoiler-gaps') gaps.push(o as THREE.Mesh); });
    expect(gaps.length).toBeGreaterThanOrEqual(2);
    for (const g of gaps) expect(g.geometry.getAttribute('position').count).toBeGreaterThan(12 * 3);
    // A panel raised shows its cavity's floor, a closed one does not.
    const beds: THREE.Mesh[] = [];
    gltf.scene.traverse(o => { if (o.name === 'spoiler-bed') beds.push(o as THREE.Mesh); });
    expect(beds.length).toBeGreaterThanOrEqual(6);
    expect(beds.every(b => !b.visible)).toBe(true);
    const rest = rods.map(r => r.scale.y);
    wells.update({});
    const closed = rods.map(r => r.scale.y);
    const values: Record<string, number> = {};
    // Forty degrees up (the inboard panels' steps are in degrees, the others' in fractions of their travel).
    for (const node of gltf.scene.children) for (const s of (node.userData.anim ?? []) as Step[]) if (s.v.startsWith('controls/flight/spoiler-')) values[s.v] = 40 / Math.abs(s.f);
    wells.update(values);
    expect(beds.every(b => b.visible)).toBe(true);
    // Raised, each panel's attachment moves away from the foot of the rod, so the rod is longer.
    rods.forEach((r, i) => { expect(closed[i]).toBeGreaterThan(0.05); expect(r.scale.y, `rod ${i}`).not.toBeCloseTo(closed[i], 3); });
    expect(rest.every(y => y === 1)).toBe(true);
    process.stderr.write(`wells built in ${took.toFixed(0)} ms\n`);
  });
});
