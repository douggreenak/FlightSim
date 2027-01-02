import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bladesApart } from '../src/aircraft3d';

/** A propeller of two parts: a spinner (triangles within 0.1 m of the axis) and a blade (triangles 0.3 to 0.8 m out), one mesh. */
function propeller() {
  const g = new THREE.BufferGeometry();
  const positions = [
    // Spinner: one triangle round the axis.
    0.02, 0.02, 0.1, -0.02, 0.03, 0.0, 0.0, -0.05, 0.0,
    // Blade: two triangles far along y.
    0.05, 0.3, 0, -0.05, 0.3, 0, 0.0, 0.8, 0,
    0.05, 0.31, 0, -0.05, 0.31, 0, 0.0, 0.7, 0,
  ];
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  mesh.name = 'propeller';
  return mesh;
}

describe('the propeller split into spinner and blades', () => {
  it('leaves the spinner on the mesh and gives the blades their own mesh, a child that turns with it', () => {
    const prop = propeller();
    const blades = bladesApart(prop, 0.15);
    expect(blades).toHaveLength(1);
    expect(blades[0].parent).toBe(prop);
    expect(prop.geometry.index!.count).toBe(3);
    expect(blades[0].geometry.index!.count).toBe(6);
    expect(blades[0].material).toBe(prop.material);
  });
  it('hiding the blades leaves the spinner drawn', () => {
    const prop = propeller();
    const [blade] = bladesApart(prop, 0.15);
    blade.visible = false;
    expect(prop.visible).toBe(true);
    expect(prop.geometry.index!.count).toBe(3);
  });
  it('does nothing to a part that is all spinner or all blade, and never splits twice', () => {
    const all = propeller();
    expect(bladesApart(all, 5)).toEqual([]);
    expect(bladesApart(all, 0)).toEqual([]);
    const twice = propeller();
    expect(bladesApart(twice, 0.15)).toHaveLength(1);
  });
});
