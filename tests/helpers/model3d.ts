import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pose, type Step, type Values } from '../../src/rig';

/**
 * The drawn aircraft's moving parts, driven the way the page drives them (`src/rig.ts`), so that a test can ask which
 * way a part actually moves when a control is moved. Model axes: x to the right, y up, z aft (the nose is toward -z).
 */
export async function loadModel(file: string) {
  const buffer = await readFile(`public/models/${file}.glb`);
  const gltf = await new GLTFLoader().parseAsync(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer, '');
  const nodes = gltf.scene.children.filter(n => (n.userData.anim as Step[] | undefined)?.length);
  return { nodes, file };
}
export type Model = Awaited<ReturnType<typeof loadModel>>;

/** The animated parts that a property moves. */
export const movedBy = (model: Model, property: string | RegExp) =>
  model.nodes.filter(n => (n.userData.anim as Step[]).some(s => (typeof property === 'string' ? s.v === property : property.test(s.v))));

/** Every vertex of a part, where the given values put it. */
function vertices(node: THREE.Object3D, values: Values): THREE.Vector3[] {
  node.matrixAutoUpdate = false;
  pose(node.matrix, node.userData.anim as Step[], values);
  node.updateMatrixWorld(true);
  const out: THREE.Vector3[] = [];
  node.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const p = o.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld));
  });
  return out;
}

/** Which vertices to follow: the far edge of a part along an axis, or all of them. */
export type Pick = 'aft' | 'top' | 'all' | 'right';
const AXIS = { aft: 'z', top: 'y', right: 'x' } as const;

/**
 * How far the chosen points of a part (their average) move between two sets of values: the trailing edge (aft) of a
 * surface, the top of a wheel or lever, or the whole part.
 */
export function shift(node: THREE.Object3D, from: Values, to: Values, pick: Pick): THREE.Vector3 {
  const a = vertices(node, from), b = vertices(node, to);
  let chosen = a.map((_, i) => i);
  if (pick !== 'all') {
    const k = AXIS[pick];
    const values = a.map(v => v[k]);
    const low = Math.min(...values), high = Math.max(...values);
    chosen = chosen.filter(i => a[i][k] >= high - 0.12 * (high - low));
  }
  const d = new THREE.Vector3();
  for (const i of chosen) d.add(b[i]).sub(a[i]);
  return d.divideScalar(chosen.length);
}
