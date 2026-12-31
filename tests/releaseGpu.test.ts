import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { releaseGpu } from '../src/aircraft3d';

/** Counts the `dispose` events three.js sends when something's graphics memory is let go. */
function watch(...things: (THREE.Texture | THREE.BufferGeometry)[]) {
  const freed = new Set<unknown>();
  for (const t of things) t.addEventListener('dispose', () => freed.add(t));
  return freed;
}

describe('letting go of an aircraft that is not on show', () => {
  it('frees the geometry and every picture of its materials, once, and leaves renderer targets alone', () => {
    const paint = new THREE.Texture(), normal = new THREE.Texture(), shared = new THREE.Texture();
    const reflection = new THREE.WebGLRenderTarget(4, 4).texture;
    const geometry = new THREE.BoxGeometry();
    const a = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: paint, normalMap: normal, envMap: reflection, emissiveMap: shared }));
    const b = new THREE.Mesh(geometry, [new THREE.MeshStandardMaterial({ map: shared }), new THREE.MeshBasicMaterial({ color: 'red' })]);
    const group = new THREE.Group().add(a), cockpit = new THREE.Group().add(b);
    const freed = watch(paint, normal, shared, reflection, geometry);
    releaseGpu(group, cockpit);
    expect([...freed]).toEqual(expect.arrayContaining([paint, normal, shared, geometry]));
    expect(freed.has(reflection)).toBe(false);
    expect(freed.size).toBe(4);
  });
  it('is harmless on an empty group, and on things that are drawn again afterwards', () => {
    expect(() => releaseGpu(new THREE.Group())).not.toThrow();
    const texture = new THREE.Texture(), mesh = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: texture }));
    const version = texture.version;
    releaseGpu(mesh);
    releaseGpu(mesh);
    // Nothing else is touched: the picture and the mesh keep what they need to be uploaded again.
    expect(texture.version).toBe(version);
    expect(mesh.material).toBeInstanceOf(THREE.MeshBasicMaterial);
  });
});
