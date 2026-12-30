import * as THREE from 'three';

const solid = (color: string) => new THREE.MeshLambertMaterial({ color });

/** A bar of square section from one point to another. */
function bar(parent: THREE.Object3D, from: [number, number, number], to: [number, number, number], thick: number, material: THREE.Material) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thick, thick, a.distanceTo(b)), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.lookAt(b);
  parent.add(mesh);
  return mesh;
}

function slab(parent: THREE.Object3D, size: [number, number, number], at: [number, number, number], material: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...at);
  parent.add(mesh);
  return mesh;
}

/**
 * The inside of an aircraft as seen from the left seat, which is at the origin, looking along -z.
 * The instruments themselves are the panel drawn over the bottom of the screen.
 */
function cessna() {
  const g = new THREE.Group(), trim = solid('#2b2e33'), dash = solid('#191b1e'), lining = solid('#8d8a82'), seat = solid('#4a4f57'), white = solid('#e8ebee');
  // Glareshield and the panel beneath it; the right seat is 0.55 m over.
  slab(g, [1.25, 0.05, 0.28], [0.26, -0.19, -0.74], dash);
  slab(g, [1.25, 0.5, 0.04], [0.26, -0.45, -0.66], trim);
  for (const x of [-0.36, 0.88]) {
    // Windscreen posts, door frames and sill.
    bar(g, [x, -0.2, -0.78], [x * 0.92 + 0.02, 0.33, -0.3], 0.035, trim);
    bar(g, [x, -0.24, -0.66], [x, -0.24, 0.6], 0.06, lining);
    bar(g, [x, -0.24, 0.32], [x, 0.36, 0.3], 0.03, lining);
    slab(g, [0.04, 0.6, 1.3], [x, -0.56, -0.02], lining);
  }
  bar(g, [-0.36, 0.33, -0.3], [0.88, 0.33, -0.3], 0.04, trim);
  slab(g, [1.28, 0.04, 0.9], [0.26, 0.37, 0.15], lining);
  slab(g, [1.28, 0.05, 1.5], [0.26, -0.86, -0.05], dash);
  slab(g, [0.4, 0.62, 0.12], [0.55, -0.5, 0.25], seat);
  // The high wing and its strut, seen out of the side windows.
  for (const s of [-1, 1]) {
    const root = s < 0 ? -0.36 : 0.88;
    slab(g, [4.9, 0.1, 1.55], [root + s * 2.45, 0.44, 0.25], white);
    bar(g, [root + s * 0.05, -0.75, -0.05], [root + s * 2.2, 0.4, 0.1], 0.07, white);
    // Cowling below the windscreen.
  }
  slab(g, [0.7, 0.08, 1.2], [0.26, -0.46, -1.45], white);
  const yoke = new THREE.Group();
  yoke.position.set(0, -0.36, -0.52);
  bar(yoke, [-0.13, 0, 0], [0.13, 0, 0], 0.028, dash);
  for (const x of [-0.13, 0.13]) bar(yoke, [x, 0, 0], [x, 0.09, 0], 0.028, dash);
  bar(yoke, [0, 0, 0], [0, 0, -0.14], 0.025, seat);
  g.add(yoke);
  return { group: g, yoke };
}

function jet() {
  const g = new THREE.Group(), frame = solid('#6f747b'), dash = solid('#2c3035'), lining = solid('#9a958a'), seat = solid('#3d4653');
  slab(g, [2.1, 0.05, 0.34], [0.52, -0.2, -0.86], dash);
  slab(g, [2.1, 0.55, 0.05], [0.52, -0.5, -0.74], frame);
  // Centre post and the two main windows each side of it, then the side windows.
  bar(g, [0.52, -0.2, -1.02], [0.52, 0.32, -0.5], 0.05, frame);
  for (const s of [-1, 1]) {
    const x = 0.52 + s * 0.98;
    bar(g, [0.52 + s * 0.82, -0.2, -0.95], [0.52 + s * 0.74, 0.32, -0.48], 0.05, frame);
    bar(g, [x, -0.2, -0.45], [x - s * 0.08, 0.32, -0.25], 0.05, frame);
    bar(g, [0.52 + s * 0.82, -0.22, -0.95], [x, -0.22, -0.1], 0.07, frame);
    bar(g, [x, -0.22, -0.1], [x, -0.22, 0.7], 0.07, lining);
    slab(g, [0.05, 0.7, 1.7], [x, -0.6, -0.05], lining);
  }
  bar(g, [-0.22, 0.32, -0.48], [1.26, 0.32, -0.48], 0.06, frame);
  slab(g, [2.1, 0.05, 1.3], [0.52, 0.39, 0.17], lining);
  slab(g, [2.1, 0.05, 1.7], [0.52, -0.95, -0.05], dash);
  slab(g, [0.34, 0.45, 1], [0.52, -0.68, -0.25], frame);
  slab(g, [0.45, 0.7, 0.14], [1.04, -0.5, 0.35], seat);
  const yoke = new THREE.Group();
  yoke.position.set(0, -0.42, -0.52);
  bar(yoke, [-0.15, 0, 0], [0.15, 0, 0], 0.035, dash);
  for (const x of [-0.15, 0.15]) bar(yoke, [x, 0, 0], [x, 0.1, 0], 0.035, dash);
  bar(yoke, [0, 0, 0], [0, -0.4, 0], 0.045, seat);
  g.add(yoke);
  return { group: g, yoke };
}

export function createCockpits() {
  const kinds = { c172: cessna(), b738max: jet() };
  return {
    kinds,
    /** Moves the control column with the controls. */
    animate(id: keyof typeof kinds, controls: { aileron: number; elevator: number }) {
      const { yoke } = kinds[id];
      yoke.rotation.z = -controls.aileron * 0.9;
      yoke.position.z = -0.52 - controls.elevator * 0.07;
    },
  };
}
