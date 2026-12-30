import * as THREE from 'three';
import type { Shadows } from './shadows';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Colours a geometry from dark at the bottom to light at the top. */
function graded(geometry: THREE.BufferGeometry, height: number) {
  const y = geometry.getAttribute('position');
  const colour = new Float32Array(y.count * 3);
  for (let i = 0; i < y.count; i++) colour.fill(0.55 + 0.65 * Math.max(0, Math.min(1, y.getY(i) / height)), i * 3, i * 3 + 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  return geometry;
}

/** Spruce and birch, the two common trees round Fairbanks, a few triangles each. */
export function createTreeKinds(shadows: Shadows) {
  // Ragged tiers of drooping branches make a spruce; foot at the origin.
  const bough = (radius: number, height: number, y: number, turn: number) => {
    const cone = new THREE.ConeGeometry(radius, height, 12, 1, true);
    const p = cone.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) continue; // The tip stays put.
      const reach = Math.round((Math.atan2(p.getX(i), p.getZ(i)) * 12) / (Math.PI * 2)) % 2 ? 0.55 : 1.12;
      p.setXYZ(i, p.getX(i) * reach, p.getY(i) + (reach > 1 ? -0.35 : 0.35), p.getZ(i) * reach);
    }
    cone.computeVertexNormals();
    return cone.rotateY(turn).translate(0, y, 0);
  };
  const trunk = (radius: number, height: number) => new THREE.CylinderGeometry(radius * 0.6, radius, height, 5, 1, true).translate(0, height / 2, 0);
  const spruce = graded(mergeGeometries([
    trunk(0.28, 3), bough(2.5, 3.6, 3.6, 0), bough(2.05, 3.3, 5.5, 0.3), bough(1.6, 3, 7.3, 0.55), bough(1.1, 2.9, 9.1, 0.1),
  ]), 11.5);
  // A birch crown is a loose cluster of small, uneven clumps.
  const clump = (radius: number, x: number, y: number, z: number) =>
    new THREE.IcosahedronGeometry(radius, 0).rotateX(x * 2.1 + y).rotateY(z * 3.7 + y * 1.3).scale(1, 1.2, 1).translate(x, y, z);
  const birch = graded(mergeGeometries([
    trunk(0.22, 4).toNonIndexed(), clump(1.6, 0, 5.3, 0), clump(1.2, 1.3, 6.2, 0.5), clump(1.15, -1.2, 6.4, -0.5), clump(1.2, 0.3, 7.2, -1),
    clump(1.1, -0.4, 7.5, 0.9), clump(0.95, 0.5, 8.6, 0.2), clump(0.8, -1.3, 4.9, 0.8), clump(0.8, 1.1, 4.7, -0.9),
  ]), 9.5);
  // Beyond a few hundred metres a tree is only a few pixels: a handful of triangles will do.
  const spruceFar = graded(new THREE.ConeGeometry(2.4, 10, 4, 1, true).translate(0, 6, 0).toNonIndexed(), 11.5);
  const birchFar = graded(new THREE.OctahedronGeometry(2.8, 0).scale(1, 1.6, 1).translate(0, 5.5, 0), 9.5);
  const leaf = () => new THREE.MeshLambertMaterial({ vertexColors: true });
  const kinds = [
    { geometry: spruce, far: spruceFar, material: leaf(), summer: new THREE.Color('#41603a'), winter: new THREE.Color('#5d6f66') },
    { geometry: birch, far: birchFar, material: leaf(), summer: new THREE.Color('#58733a'), winter: new THREE.Color('#8b8078') },
  ];
  kinds.forEach(k => k.material.color.copy(k.summer));
  kinds[1].material.alphaHash = true;
  kinds[1].material.opacity = 0.8;

  return {
    /** Turns birches bare and frosts the spruce. */
    setSnow(amount: number) {
      kinds.forEach(k => k.material.color.copy(k.summer).lerp(k.winter, amount));
      // Speckled gaps between the leaves; far more of them once the leaves have fallen.
      const birches = kinds[1].material;
      birches.opacity = amount > 0.75 ? 0.35 : 0.8;
    },
    /** For each kind of tree at these places: a detailed mesh with shadows and a cheap one for far off. */
    plant(places: THREE.Vector3[]): THREE.InstancedMesh[] {
      const chosen: THREE.Vector3[][] = [[], []];
      // Birches grow in stands, so pick them by neighbourhood with a little mixing.
      places.forEach((at, i) => chosen[Math.sin(at.x / 70) * Math.cos(at.z / 55) + ((i * 31) % 10) / 14 > 0.75 ? 1 : 0].push(at));
      const matrix = new THREE.Matrix4(), size = new THREE.Vector3(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
      return chosen.flatMap((list, kind) => {
        if (!list.length) return [];
        const mesh = new THREE.InstancedMesh(kinds[kind].geometry, kinds[kind].material, list.length);
        list.forEach((at, i) => {
          const k = 0.55 + ((i * 7919) % 100) / 110, wide = 0.8 + ((i * 101) % 50) / 100;
          mesh.setMatrixAt(i, matrix.compose(at, turn.setFromAxisAngle(up, i * 2.4), size.set(k * wide, k, k * wide)));
          const shade = 0.75 + ((i * 3571) % 100) / 200;
          mesh.setColorAt(i, tint.setRGB(shade * (0.92 + ((i * 17) % 10) / 60), shade, shade * 0.95));
        });
        mesh.computeBoundingSphere();
        const far = new THREE.InstancedMesh(kinds[kind].far, kinds[kind].material, list.length);
        far.instanceMatrix = mesh.instanceMatrix;
        far.instanceColor = mesh.instanceColor;
        far.boundingSphere = mesh.boundingSphere;
        const shadow = shadows.of(mesh);
        mesh.userData.near = shadow.userData.near = true;
        far.userData.near = false;
        return [mesh, shadow, far];
      });
    },
  };
}
