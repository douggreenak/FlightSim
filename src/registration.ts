import * as THREE from 'three';

/**
 * Registrations on the 737's fuselage. The livery picture has the artwork's registration painted in (and was a blur of
 * a few pixels there); `tools/blank_livery_marks.py` paints it out, and here it is drawn again as a sharp decal cut
 * out of the fuselage's own triangles where the lettering went, so that each jet can carry its own.
 */

/** A rectangle of the livery picture, as fractions of its width and height, measured from its top left corner. */
export interface PictureRect { x0: number; y0: number; x1: number; y1: number }

/** The two registrations in the 8192 pixel artwork (one on each side of the fuselage, aft of the flag), as where the old lettering stood. */
const ART = 8192;
export const REGISTRATION_BOXES: { rect: PictureRect; flagLeft: boolean }[] = [
  { rect: { x0: 2160 / ART, y0: 292 / ART, x1: 2545 / ART, y1: 385 / ART }, flagLeft: true },
  { rect: { x0: 5625 / ART, y0: 1520 / ART, x1: 6015 / ART, y1: 1618 / ART }, flagLeft: true },
];

/** The registration of the player's 737, and the others (plausible Alaska Airlines marks, not a record of any real aircraft's gate). */
export const PLAYER_REGISTRATION = 'N823AK';
export const GATE_REGISTRATIONS = [
  'N913AK', 'N915AK', 'N917AK', 'N921AK', 'N924AK', 'N927AK', 'N933AK', 'N936AK', 'N941AK', 'N944AK', 'N962AK', 'N971AK',
  'N279AK', 'N281AK', 'N284AK', 'N288AK', 'N290AK', 'N293AK', 'N471AS', 'N474AS', 'N478AS', 'N562AS', 'N587AS', 'N605AS',
];

/** A small stable hash of a string (FNV-1a), for choosing by name. */
export function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
}

/**
 * The registration of the jet at a gate: the same for the same gate every time (a gate's seed is its airport and its number),
 * and the next free one of the pool where another jet at the field has it already.
 */
export function gateRegistration(seed: string, taken: ReadonlySet<string> = new Set()): string {
  const start = hash(seed) % GATE_REGISTRATIONS.length;
  for (let i = 0; i < GATE_REGISTRATIONS.length; i++) {
    const reg = GATE_REGISTRATIONS[(start + i) % GATE_REGISTRATIONS.length];
    if (!taken.has(reg)) return reg;
  }
  return GATE_REGISTRATIONS[start];
}

interface Corner { p: number[]; t: number[]; n: number[] }

/** Clips a convex polygon against one half plane of (u, v) picture coordinates; `keep` is positive inside. */
function clipPolygon(poly: Corner[], keep: (c: Corner) => number): Corner[] {
  const out: Corner[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ka = keep(a), kb = keep(b);
    if (ka >= 0) out.push(a);
    if ((ka >= 0) !== (kb >= 0)) {
      const s = ka / (ka - kb);
      const mix = (x: number[], y: number[]) => x.map((v, k) => v + (y[k] - v) * s);
      out.push({ p: mix(a.p, b.p), t: mix(a.t, b.t), n: mix(a.n, b.n) });
    }
  }
  return out;
}

/**
 * The part of a mesh whose picture coordinates lie in `rect` (the picture's convention: v runs up from the bottom), as a
 * new geometry lying on the same triangles, lifted off them by `lift` metres, with uv running 0 to 1 across the rectangle
 * (v up). Triangles are clipped, not selected, so a few big triangles of a sparse model cut cleanly. The geometry's
 * positions are put through `matrix` (the mesh's place in its model).
 */
export function cutPatch(geometry: THREE.BufferGeometry, rect: PictureRect, matrix: THREE.Matrix4, lift = 0.0015): THREE.BufferGeometry | null {
  const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('uv'), nor = geometry.getAttribute('normal');
  if (!pos || !uv) return null;
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const u0 = rect.x0, u1 = rect.x1, v0 = 1 - rect.y1, v1 = 1 - rect.y0;
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  const at = (i: number): Corner => {
    const k = index ? index.getX(i) : i;
    const p = new THREE.Vector3().fromBufferAttribute(pos, k).applyMatrix4(matrix);
    const n = nor ? new THREE.Vector3().fromBufferAttribute(nor, k).applyMatrix3(normalMatrix).normalize() : new THREE.Vector3(0, 1, 0);
    return { p: p.toArray(), t: [uv.getX(k), uv.getY(k)], n: n.toArray() };
  };
  const positions: number[] = [], uvs: number[] = [], normals: number[] = [];
  for (let i = 0; i + 2 < count; i += 3) {
    let poly = [at(i), at(i + 1), at(i + 2)];
    // Quick reject: the triangle's picture box against the rectangle.
    const us = poly.map(c => c.t[0]), vs = poly.map(c => c.t[1]);
    if (Math.max(...us) < u0 || Math.min(...us) > u1 || Math.max(...vs) < v0 || Math.min(...vs) > v1) continue;
    for (const keep of [(c: Corner) => c.t[0] - u0, (c: Corner) => u1 - c.t[0], (c: Corner) => c.t[1] - v0, (c: Corner) => v1 - c.t[1]]) {
      poly = clipPolygon(poly, keep);
      if (poly.length < 3) break;
    }
    if (poly.length < 3) continue;
    // The triangle's own facing (the model's triangles may wind either way, and the normals may be smoothed): lift along the smoothed normal.
    for (let k = 1; k + 1 < poly.length; k++) {
      for (const c of [poly[0], poly[k], poly[k + 1]]) {
        positions.push(c.p[0] + c.n[0] * lift, c.p[1] + c.n[1] * lift, c.p[2] + c.n[2] * lift);
        uvs.push((c.t[0] - u0) / (u1 - u0), (c.t[1] - v0) / (v1 - v0));
        normals.push(...c.n);
      }
    }
  }
  if (!positions.length) return null;
  const patch = new THREE.BufferGeometry();
  patch.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  patch.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  patch.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return patch;
}

/** The lettering on a transparent canvas, in the artwork's navy, sized as the painted registration was: left in its box, on the baseline. */
export function drawRegistration(canvas: HTMLCanvasElement, text: string, box: { w: number; h: number }) {
  const scale = 4;
  canvas.width = Math.round(box.w * scale);
  canvas.height = Math.round(box.h * scale);
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#00416a';
  g.textBaseline = 'alphabetic';
  // Cap height 65 of 93 px in the artwork for 6 characters ending 26 px before the edge of the box.
  const family = '"Helvetica Neue", "Nimbus Sans", Helvetica, Arial, sans-serif';
  g.font = `bold ${Math.round(90 * scale * 0.92)}px ${family}`;
  const want = box.w * scale * 0.895;
  const width = g.measureText(text).width;
  const size = Math.round(90 * scale * 0.92 * Math.min(1.12, want / width));
  g.font = `bold ${size}px ${family}`;
  g.fillText(text, 14 * scale, 81 * scale);
}

/** The pieces a jet's registration is made of, for one model: the patches of fuselage it sits on, made once. */
export function registrationPatches(meshes: THREE.Mesh[], root: THREE.Object3D, isFuselage: (m: THREE.Mesh) => boolean): { geometry: THREE.BufferGeometry; flagLeft: boolean; box: { w: number; h: number } }[] {
  root.updateMatrixWorld(true);
  const inverse = root.matrixWorld.clone().invert();
  const found: { geometry: THREE.BufferGeometry; flagLeft: boolean; box: { w: number; h: number } }[] = [];
  for (const { rect, flagLeft } of REGISTRATION_BOXES) {
    for (const mesh of meshes) {
      if (!isFuselage(mesh)) continue;
      const patch = cutPatch(mesh.geometry, rect, inverse.clone().multiply(mesh.matrixWorld));
      if (patch) found.push({ geometry: patch, flagLeft, box: { w: (rect.x1 - rect.x0) * ART, h: (rect.y1 - rect.y0) * ART } });
    }
  }
  return found;
}

const made = new Map<string, THREE.CanvasTexture>();
/** A material that letters `text` on a patch (the same text shares one picture). */
export function registrationMaterial(text: string, box: { w: number; h: number }, anisotropy = 8): THREE.MeshStandardMaterial {
  const key = `${text}|${box.w}x${box.h}`;
  let map = made.get(key);
  if (!map) {
    const canvas = document.createElement('canvas');
    drawRegistration(canvas, text, box);
    map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = anisotropy;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    made.set(key, map);
  }
  return new THREE.MeshStandardMaterial({
    map, transparent: true, roughness: 0.25, metalness: 0, envMapIntensity: 0.6,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide,
  });
}
