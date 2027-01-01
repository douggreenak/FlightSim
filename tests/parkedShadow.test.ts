import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeProxy, contactPatches } from '../src/terrain/parkedShadow';

describe('parked jet shadow proxy', () => {
  it('bakes the casting meshes into one merged silhouette in the model space, leaving out lamps, glass and hidden parts', () => {
    const root = new THREE.Group();
    const lit = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshStandardMaterial());
    lit.position.set(0, 2, -3);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ transparent: true }));
    const quiet = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    quiet.userData.noShadow = true;
    root.add(lit, lamp, glass, quiet);
    root.position.set(100, 5, 40); // Placing the model in the world must not move the baked shape.
    root.rotation.y = 1;
    const { geometry, box, triangles, sourceTriangles } = bakeProxy(root, 0.2);
    expect(sourceTriangles).toBe(48 * 32 * 2 - 2 * 48);
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThan(sourceTriangles);
    expect(geometry.getIndex()!.count).toBe(triangles * 3);
    expect(box.min.y).toBeGreaterThan(0.7);
    expect(box.max.y).toBeLessThan(3.3);
    expect(box.max.z).toBeLessThan(-1.7);
  });

  it('puts one patch under the fuselage and one under each wheel, flat at the given height', () => {
    const box = new THREE.Box3(new THREE.Vector3(-18, 0, -20), new THREE.Vector3(18, 12, 20));
    const { blob, spots } = contactPatches(box, [[0, -1, -14], [-2.85, -1, 1.5], [2.85, -1, 1.5]], -3.2);
    expect(blob.getAttribute('position').count).toBe(4);
    expect(spots.getAttribute('position').count).toBe(12);
    const ys = new Set<number>();
    for (const g of [blob, spots]) for (let i = 0; i < g.getAttribute('position').count; i++) ys.add(Math.round(g.getAttribute("position").getY(i) * 100) / 100);
    expect([...ys]).toEqual([-3.2]);
  });
});
