import * as THREE from 'three';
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
export function createTreeKinds() {
  // Two ragged tiers make a spruce; foot at the origin.
  const spruce = graded(mergeGeometries([
    new THREE.ConeGeometry(2.6, 7, 6, 1, true).translate(0, 5, 0),
    new THREE.ConeGeometry(1.8, 6, 5, 1, true).translate(0, 8.5, 0),
  ]), 11.5);
  const birch = graded(new THREE.IcosahedronGeometry(2.6, 0).scale(1, 1.6, 1).translate(0, 5.5, 0), 9.5);
  const leaf = () => new THREE.MeshLambertMaterial({ vertexColors: true });
  const kinds = [
    { geometry: spruce, material: leaf(), summer: new THREE.Color('#41603a'), winter: new THREE.Color('#5d6f66') },
    { geometry: birch, material: leaf(), summer: new THREE.Color('#6d8a3c'), winter: new THREE.Color('#8b8078') },
  ];
  kinds.forEach(k => k.material.color.copy(k.summer));

  return {
    /** Turns birches bare and frosts the spruce. */
    setSnow(amount: number) {
      kinds.forEach(k => k.material.color.copy(k.summer).lerp(k.winter, amount));
    },
    /** One instanced mesh per kind for trees at these places. */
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
        return [mesh];
      });
    },
  };
}
