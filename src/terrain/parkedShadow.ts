import * as THREE from 'three';
import type { Atmosphere } from '../atmosphere';
import { BLOB_DARK, CONTACT_PER_COPY, PER_COPY, blobSize, blobTexture, spotTexture } from '../aircraftShadow';
import { RISE_GLSL, pavementRise } from './pavement';

/**
 * The shadow of an airliner standing at a gate, and the patch of shade under it. The aircraft you fly has its own (aircraftShadow.ts, a full copy of the
 * model carried down the sun's rays); a row of parked jets cannot each carry two more copies of a model with tens of thousands of triangles, and the sun's shadow
 * map only covers the square around the aircraft you fly, so the jets beyond it had no shadow at all and stood on the apron as if cut out. Each gets instead one
 * coarse copy of the silhouette (the model's vertices merged on a grid of a few centimetres: a fraction of its triangles, with position and nothing else),
 * carried down the sun's rays by the vertex shader, and a flat patch of contact shade: the same strengths as the aircraft you fly, so that your own jet and the
 * ones beside it look alike.
 */

/** Where the parked jet's wheels touch, below its origin: metres (the same as `ParkedJet.height`). */
export const STAND_HEIGHT = 3.29;

/** A casting mesh: solid, lit, and not inside something marked as casting none. */
function casts(o: THREE.Object3D, root: THREE.Object3D) {
  const m = o as THREE.Mesh;
  if (!m.isMesh || !m.geometry || (m as THREE.InstancedMesh).isInstancedMesh || !m.visible) return false;
  const material = m.material as THREE.Material;
  if (material instanceof THREE.MeshBasicMaterial || material.transparent) return false;
  for (let n: THREE.Object3D | null = o; n; n = n.parent) {
    if (n.userData.noShadow || !n.visible) return false;
    if (n === root) break;
  }
  return true;
}

/**
 * Every casting triangle of a model, in the model's own space, with nearby vertices merged (`cell` metres): the silhouette to shadow, with no detail.
 * Triangles that collapse to a point or a line are dropped.
 */
export function bakeProxy(root: THREE.Object3D, cell = 0.12): { geometry: THREE.BufferGeometry; box: THREE.Box3; triangles: number; sourceTriangles: number } {
  root.updateWorldMatrix(true, true);
  const inverse = new THREE.Matrix4().copy(root.matrixWorld).invert(), to = new THREE.Matrix4(), v = new THREE.Vector3();
  const slot = new Map<number, number>(), positions: number[] = [], index: number[] = [];
  let source = 0;
  const key = (x: number, y: number, z: number) => ((Math.round(x / cell) + 16384) * 32768 + (Math.round(y / cell) + 16384)) * 32768 + (Math.round(z / cell) + 16384);
  root.traverse(o => {
    if (!casts(o, root)) return;
    const mesh = o as THREE.Mesh, position = mesh.geometry.getAttribute('position');
    if (!position) return;
    to.multiplyMatrices(inverse, mesh.matrixWorld);
    const map = new Int32Array(position.count);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(to);
      const k = key(v.x, v.y, v.z);
      let at = slot.get(k);
      if (at === undefined) { at = positions.length / 3; slot.set(k, at); positions.push(v.x, v.y, v.z); }
      map[i] = at;
    }
    const idx = mesh.geometry.index, count = idx ? idx.count : position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const a = map[idx ? idx.getX(i) : i], b = map[idx ? idx.getX(i + 1) : i + 1], c = map[idx ? idx.getX(i + 2) : i + 2];
      source++;
      if (a !== b && b !== c && a !== c) index.push(a, b, c);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeBoundingBox();
  return { geometry, box: geometry.boundingBox!.clone(), triangles: index.length / 3, sourceTriangles: source };
}

/** What a parked jet model gives: its silhouette, and where its wheels and fuselage are, measured once. */
export interface ParkedProxy { geometry: THREE.BufferGeometry; /** The contact patches, flat, for the Low tier too: one under the fuselage, one under each wheel. */ patches: { blob: THREE.BufferGeometry; spots: THREE.BufferGeometry } }

/** The flat geometry of the contact patches, in the model's space, at height `y` (the wheels' level). */
export function contactPatches(box: THREE.Box3, wheels: [number, number, number][], y: number): ParkedProxy['patches'] {
  const length = Math.min(60, box.max.z - box.min.z), [halfLength, halfWidth] = blobSize(length), centre = (box.max.z + box.min.z) / 2, x = (box.max.x + box.min.x) / 2;
  const quad = (cx: number, cz: number, hx: number, hz: number, out: number[], uvs: number[], base: number[]) => {
    const k = out.length / 3;
    out.push(cx - hx, y, cz + hz, cx + hx, y, cz + hz, cx - hx, y, cz - hz, cx + hx, y, cz - hz);
    uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    base.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
  };
  const make = (parts: { cx: number; cz: number; hx: number; hz: number }[]) => {
    const p: number[] = [], uv: number[] = [], i: number[] = [];
    parts.forEach(q => quad(q.cx, q.cz, q.hx, q.hz, p, uv, i));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(i);
    g.computeBoundingSphere();
    return g;
  };
  return {
    blob: make([{ cx: x, cz: centre, hx: halfWidth, hz: halfLength }]),
    // The same spot under a tyre as the aircraft you fly: a little over half a metre wide, twice that long.
    spots: make(wheels.map(([wx, , wz]) => ({ cx: wx, cz: wz, hx: 0.35, hz: 0.66 }))),
  };
}

const LIFT = 0.12;

/** The materials shared by every parked jet, and the strength they show with. */
export function createParkedShadows(air: Atmosphere) {
  const sun = new THREE.MeshBasicMaterial({
    color: '#000', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    stencilWrite: true, stencilRef: 9, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  });
  sun.customProgramCacheKey = () => 'parked-shadow';
  sun.onBeforeCompile = shader => {
    shader.uniforms.sunDir = air.sunDir;
    shader.vertexShader = 'uniform vec3 sunDir;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 world = modelMatrix * vec4(transformed, 1.0);
      float groundY = (modelMatrix * vec4(0.0, ${(-STAND_HEIGHT).toFixed(2)}, 0.0, 1.0)).y;
      float up = max(world.y - groundY, 0.0);
      world.xz -= sunDir.xz / max(sunDir.y, 0.15) * up;
      world.y = groundY + ${LIFT.toFixed(2)};
      { vec3 rw = world.xyz; world.y += ${RISE_GLSL}; }
      vec4 mvPosition = viewMatrix * world;
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  const contact = new THREE.MeshBasicMaterial({
    color: '#000', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    stencilWrite: true, stencilRef: 10, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  });
  contact.customProgramCacheKey = () => 'parked-contact';
  contact.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float vUp;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 world = modelMatrix * vec4(transformed, 1.0);
      float groundY = (modelMatrix * vec4(0.0, ${(-STAND_HEIGHT).toFixed(2)}, 0.0, 1.0)).y;
      vUp = max(world.y - groundY, 0.0);
      world.y = groundY + ${(LIFT + 0.02).toFixed(2)};
      { vec3 rw = world.xyz; world.y += ${RISE_GLSL}; }
      vec4 mvPosition = viewMatrix * world;
      gl_Position = projectionMatrix * mvPosition;
    `);
    shader.fragmentShader = 'varying float vUp;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      diffuseColor.a *= pow(clamp(1.0 - vUp / ${CONTACT_REACH.toFixed(1)}, 0.0, 1.0), 1.2);
    `);
  };
  const blobMaterial = pavementRise(new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const spotMaterial = pavementRise(new THREE.MeshBasicMaterial({ map: spotTexture(), transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  return {
    /**
     * The meshes to stand beside a jet placed at `at` (its origin, `STAND_HEIGHT` above the wheels' ground) turned by `yaw`: the projected shadow and the contact
     * shade (unless `lite`, the Low tier, which keeps only the soft patches), and the patches under fuselage and tyres.
     */
    meshes(proxy: ParkedProxy, at: THREE.Vector3, yaw: number, lite: boolean): THREE.Object3D {
      const holder = new THREE.Group();
      holder.position.copy(at);
      holder.rotation.y = yaw;
      const add = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = order;
        holder.add(mesh);
      };
      if (!lite) { add(proxy.geometry, sun, 0); add(proxy.geometry, contact, 0); }
      add(proxy.patches.blob, blobMaterial, 1);
      add(proxy.patches.spots, spotMaterial, 2);
      return holder;
    },
    /**
     * Sets how strong the shadows show: `power` (0 to 1) is the sun's, as the aircraft you fly has it (aircraftShadow's `strength`, at the ground);
     * `ambient` (0 to 1) is the sky-shade contact shadow, which needs no sun.
     */
    strength(power: number, ambient: number) {
      sun.opacity = PER_COPY * power;
      contact.opacity = CONTACT_PER_COPY * ambient;
      blobMaterial.opacity = BLOB_DARK * ambient;
      spotMaterial.opacity = 0.5 * Math.max(0.35, power) * Math.max(ambient, power);
      sun.visible = power > 0.01;
      contact.visible = blobMaterial.visible = ambient > 0.01;
      spotMaterial.visible = spotMaterial.opacity > 0.01;
    },
  };
}

/** The contact shade fades out by this height over the ground, metres (a 737's nacelles hang 0.7 m up, its belly at 1.5). */
const CONTACT_REACH = 5;
