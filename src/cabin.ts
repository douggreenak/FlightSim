import * as THREE from 'three';

/** A connected piece of a mesh: a seat, a knob, the whole cabin lining. */
export interface Piece { tris: number; min: THREE.Vector3; max: THREE.Vector3 }

export interface Look {
  /** Multiplies the soft shade baked into the mesh. */
  colour: THREE.ColorRepresentation;
  /** 0 keeps the baked shade of each corner, 1 replaces it by one even value: long thin triangles fan out spiky shade otherwise. */
  flat?: number;
  /** Faces that are meant to be level (a floor) are given a straight-up normal. */
  level?: boolean;
}

/** The shade a flattened surface gets, about the average of what the models bake. */
const EVEN = 0.7;

export interface Facet { centre: THREE.Vector3; normal: THREE.Vector3; piece: Piece }
/** Says how to paint one triangle, or leaves it be. */
export type Rule = (facet: Facet) => Look | undefined;

/** Which connected piece each triangle belongs to; corners at the same spot count as one. */
export function pieces(geometry: THREE.BufferGeometry, grid = 400): { of: Int32Array; list: Piece[] } {
  const at = geometry.getAttribute('position'), index = geometry.index;
  const triangles = index ? index.count / 3 : at.count / 3;
  const corner = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const ids = new Map<string, number>(), parent: number[] = [];
  const find = (a: number) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  const weld = (i: number) => {
    const key = `${Math.round(at.getX(i) * grid)},${Math.round(at.getY(i) * grid)},${Math.round(at.getZ(i) * grid)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = parent.length;
      ids.set(key, id);
      parent.push(id);
    }
    return id;
  };
  const first: number[] = [];
  for (let t = 0; t < triangles; t++) {
    const a = weld(corner(t, 0)), b = weld(corner(t, 1)), c = weld(corner(t, 2));
    first.push(a);
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
  }
  const of = new Int32Array(triangles), number = new Map<number, number>(), list: Piece[] = [];
  for (let t = 0; t < triangles; t++) {
    const root = find(first[t]);
    let n = number.get(root);
    if (n === undefined) {
      n = list.length;
      number.set(root, n);
      list.push({ tris: 0, min: new THREE.Vector3(Infinity, Infinity, Infinity), max: new THREE.Vector3(-Infinity, -Infinity, -Infinity) });
    }
    of[t] = n;
    const piece = list[n];
    piece.tris++;
    for (let k = 0; k < 3; k++) {
      const i = corner(t, k);
      piece.min.set(Math.min(piece.min.x, at.getX(i)), Math.min(piece.min.y, at.getY(i)), Math.min(piece.min.z, at.getZ(i)));
      piece.max.set(Math.max(piece.max.x, at.getX(i)), Math.max(piece.max.y, at.getY(i)), Math.max(piece.max.z, at.getZ(i)));
    }
  }
  return { of, list };
}

/**
 * Paints the parts of a mesh whose model left them one plain grey, through the
 * mesh's vertex colours. Triangles get corners of their own so that a floor
 * and the wall it meets can be coloured and shaded apart. `texels` is how many
 * metres one repeat of a cloth or carpet texture covers: the mesh's own
 * texture coordinates are replaced by ones projected along each face.
 */
export function dress(source: THREE.BufferGeometry, rule: Rule, texels = 0.2): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const { of, list } = pieces(source);
  const at = geometry.getAttribute('position');
  const triangles = at.count / 3;
  const colour = new Float32Array(at.count * 3).fill(1);
  const old = geometry.getAttribute('color');
  if (old) for (let i = 0; i < at.count; i++) for (let k = 0; k < 3; k++) colour[i * 3 + k] = old.getComponent(i, k);
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = new Float32Array(at.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), centre = new THREE.Vector3();
  const paint = new THREE.Color();
  for (let t = 0; t < triangles; t++) {
    a.fromBufferAttribute(at, t * 3);
    b.fromBufferAttribute(at, t * 3 + 1);
    c.fromBufferAttribute(at, t * 3 + 2);
    // The model's own normals say which way a face looks; winding can be unreliable.
    if (normal) n.set(0, 0, 0).add(new THREE.Vector3().fromBufferAttribute(normal, t * 3)).add(new THREE.Vector3().fromBufferAttribute(normal, t * 3 + 1)).add(new THREE.Vector3().fromBufferAttribute(normal, t * 3 + 2)).normalize();
    else n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
    centre.copy(a).add(b).add(c).divideScalar(3);
    const look = rule({ centre, normal: n, piece: list[of[t]] });
    // Texture coordinates by the face's main direction.
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      const [u, v] = ay >= ax && ay >= az ? [p.x, p.z] : ax >= az ? [p.z, p.y] : [p.x, p.y];
      uv[(t * 3 + k) * 2] = u / texels;
      uv[(t * 3 + k) * 2 + 1] = v / texels;
    }
    if (!look) continue;
    paint.set(look.colour);
    const flat = look.flat ?? 0;
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      for (let j = 0; j < 3; j++) {
        const shade = colour[i * 3 + j] * (1 - flat) + EVEN * flat;
        colour[i * 3 + j] = shade * [paint.r, paint.g, paint.b][j];
      }
      if (look.level && normal) normal.setXYZ(i, 0, 1, 0);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** A fine woven-cloth speckle in light greys, tinted by the vertex colours it is multiplied with. */
export function cloth(size = 128, seed = 7) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!, image = g.createImageData(size, size);
  let s = seed;
  const random = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Warp and weft threads, with grain on each.
      const weave = 0.12 * (((x >> 1) + (y >> 1)) % 2 ? 1 : -1) + 0.1 * Math.sin(x * Math.PI / 2) * Math.sin(y * Math.PI / 2);
      const v = Math.max(0, Math.min(255, 215 + weave * 255 * 0.5 + (random() - 0.5) * 46));
      const o = (y * size + x) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = v;
      image.data[o + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}
