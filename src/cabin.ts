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
  /** What the surface is made of (seat cloth, carpet, vinyl): `splitByKind` gives each its own mesh, and so its own material. */
  kind?: string;
  /** The triangle is given its own face's normal, turned to face this point (the inside of a cabin): a wall whose vertex normals are those of the corners it touches shades as dark ovals and streaks. */
  faceIn?: [number, number, number];
}

/** The shade a flattened surface gets, about the average of what the models bake. */
const EVEN = 0.7;

/** `normal` is the model's own (from its vertex normals, which a long thin triangle on a crease gets wrong); `plane` is the way the triangle itself faces, from its corners. */
export interface Facet { centre: THREE.Vector3; normal: THREE.Vector3; plane: THREE.Vector3; piece: Piece }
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
 * `texels` may name a size for each kind of surface instead. Besides the colours the geometry
 * gets `kind` (an index into `userData.kinds`) and `across` (where a corner lies over its piece's
 * width, -1 to 1: seats show their pleats and bolsters by it).
 */
export function dress(source: THREE.BufferGeometry, rule: Rule, texels: number | Record<string, number> = 0.2, options: { balance?: boolean } = {}): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const { of, list } = pieces(source);
  const at = geometry.getAttribute('position');
  const triangles = at.count / 3;
  const colour = new Float32Array(at.count * 3).fill(1);
  const old = geometry.getAttribute('color');
  if (old) for (let i = 0; i < at.count; i++) for (let k = 0; k < 3; k++) colour[i * 3 + k] = old.getComponent(i, k);
  // Some models bake their shade with one or two colour channels at zero (a corner of (0.6, 0.6, 0) and the next of (0, 0.6, 0.6)): read as a shade
  // that is a tint, and the result blotches in yellow, cyan and black. The shade is the strongest channel.
  if (options.balance) for (let i = 0; i < at.count; i++) {
    const m = balancedShade(colour[i * 3], colour[i * 3 + 1], colour[i * 3 + 2]);
    colour[i * 3] = colour[i * 3 + 1] = colour[i * 3 + 2] = m;
  }
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = new Float32Array(at.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), centre = new THREE.Vector3();
  const paint = new THREE.Color();
  const kinds: string[] = [''], kindOf = new Float32Array(at.count), across = new Float32Array(at.count);
  for (let t = 0; t < triangles; t++) {
    a.fromBufferAttribute(at, t * 3);
    b.fromBufferAttribute(at, t * 3 + 1);
    c.fromBufferAttribute(at, t * 3 + 2);
    // The model's own normals say which way a face looks; winding can be unreliable.
    if (normal) n.set(0, 0, 0).add(new THREE.Vector3().fromBufferAttribute(normal, t * 3)).add(new THREE.Vector3().fromBufferAttribute(normal, t * 3 + 1)).add(new THREE.Vector3().fromBufferAttribute(normal, t * 3 + 2)).normalize();
    else n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
    centre.copy(a).add(b).add(c).divideScalar(3);
    const piece = list[of[t]];
    const plane = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const look = rule({ centre, normal: n, plane, piece });
    let kind = kinds.indexOf(look?.kind ?? '');
    if (kind < 0) kind = kinds.push(look!.kind!) - 1;
    const texel = typeof texels === 'number' ? texels : texels[look?.kind ?? ''] ?? texels[''] ?? 0.2;
    const mid = (piece.min.x + piece.max.x) / 2, half = Math.max(1e-6, (piece.max.x - piece.min.x) / 2);
    // Texture coordinates by the face's main direction.
    // (A long thin triangle on a crease keeps the normals of the corner it touches: projected along those, its picture runs along the
    // strip and stands still across it, and the normal map of a surface with no change of picture across it goes to black. So where the
    // model's normal and the triangle's own face disagree, the picture is projected along the face.)
    const proj = Math.abs(plane.dot(n)) < 0.5 ? plane : n;
    const ax = Math.abs(proj.x), ay = Math.abs(proj.y), az = Math.abs(proj.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      const [u, v] = ay >= ax && ay >= az ? [p.x, p.z] : ax >= az ? [p.z, p.y] : [p.x, p.y];
      uv[(t * 3 + k) * 2] = u / texel;
      uv[(t * 3 + k) * 2 + 1] = v / texel;
      kindOf[t * 3 + k] = kind;
      across[t * 3 + k] = (p.x - mid) / half;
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
      else if (look.faceIn && normal) {
        const inward = a.clone().add(b).add(c).divideScalar(3).negate().add(new THREE.Vector3(...look.faceIn)), sign = Math.sign(plane.dot(inward)) || 1;
        normal.setXYZ(i, plane.x * sign, plane.y * sign, plane.z * sign);
      }
    }
    // A level face wound the wrong way (its front looks down) is drawn from behind by a double-sided material, which turns its level normal over:
    // the thin triangles of a floor's fan that are wound so showed as black dashes across the carpet. Turn the winding over instead.
    if (look.level && plane.y < 0) {
      const swapIn = (array: { length: number; [i: number]: number }, size: number) => {
        for (let k = 0; k < size; k++) {
          const x = array[(t * 3 + 1) * size + k];
          array[(t * 3 + 1) * size + k] = array[(t * 3 + 2) * size + k];
          array[(t * 3 + 2) * size + k] = x;
        }
      };
      for (let k = 0; k < 3; k++) {
        const x = at.getComponent(t * 3 + 1, k);
        at.setComponent(t * 3 + 1, k, at.getComponent(t * 3 + 2, k));
        at.setComponent(t * 3 + 2, k, x);
      }
      swapIn(colour, 3);
      swapIn(uv, 2);
      swapIn(kindOf, 1);
      swapIn(across, 1);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('kind', new THREE.BufferAttribute(kindOf, 1));
  geometry.setAttribute('across', new THREE.BufferAttribute(across, 1));
  geometry.userData.kinds = kinds;
  return geometry;
}

/** The shade a corner's baked colour stands for: its strongest channel (an even grey stays as it is). */
export function balancedShade(r: number, g: number, b: number) {
  return Math.max(r, g, b);
}

/** The triangles of a dressed geometry, one geometry for each kind of surface it holds (the plain kind is ''). */
export function splitByKind(geometry: THREE.BufferGeometry): Map<string, THREE.BufferGeometry> {
  const kinds = (geometry.userData.kinds ?? ['']) as string[], kindOf = geometry.getAttribute('kind');
  const out = new Map<string, THREE.BufferGeometry>();
  if (!kindOf) return new Map([['', geometry]]);
  const names = Object.keys(geometry.attributes);
  const triangles = kindOf.count / 3;
  const counts = kinds.map(() => 0);
  for (let t = 0; t < triangles; t++) counts[kindOf.getX(t * 3)]++;
  kinds.forEach((name, id) => {
    if (!counts[id]) return;
    const part = new THREE.BufferGeometry();
    for (const key of names) {
      if (key === 'kind') continue;
      const from = geometry.getAttribute(key) as THREE.BufferAttribute, size = from.itemSize;
      const data = new (from.array.constructor as new (n: number) => Float32Array)(counts[id] * 3 * size);
      let w = 0;
      for (let t = 0; t < triangles; t++) {
        if (kindOf.getX(t * 3) !== id) continue;
        for (let k = 0; k < 3 * size; k++) data[w++] = from.array[t * 3 * size + k];
      }
      part.setAttribute(key, new THREE.BufferAttribute(data, size, from.normalized));
    }
    out.set(name, part);
  });
  return out;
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
  map.anisotropy = 16;
  return map;
}

/** Takes out the triangles whose middle lies in any of the boxes (a part of the model that is to be replaced by a better one). */
export function dropInside(source: THREE.BufferGeometry, boxes: THREE.Box3[]): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const at = geometry.getAttribute('position'), triangles = at.count / 3;
  const centre = new THREE.Vector3(), keep: number[] = [];
  for (let t = 0; t < triangles; t++) {
    centre.set(0, 0, 0);
    for (let k = 0; k < 3; k++) centre.add(new THREE.Vector3().fromBufferAttribute(at, t * 3 + k));
    centre.divideScalar(3);
    if (!boxes.some(b => b.containsPoint(centre))) keep.push(t);
  }
  if (keep.length === triangles) return source;
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(geometry.attributes)) {
    const from = geometry.getAttribute(name) as THREE.BufferAttribute, size = from.itemSize;
    const data = new (from.array.constructor as new (n: number) => Float32Array)(keep.length * 3 * size);
    keep.forEach((t, i) => { for (let k = 0; k < 3 * size; k++) data[i * 3 * size + k] = from.array[t * 3 * size + k]; });
    out.setAttribute(name, new THREE.BufferAttribute(data, size, from.normalized));
  }
  return out;
}

/**
 * Takes out the hairline triangles a model leaves along its edges (a long edge, almost no width). They have no
 * surface to light, so they only draw as black or sparkling dotted lines across a carpet or a panel.
 * `minLength` and `maxWidth` are in the model's metres.
 */
export function dropSlivers(source: THREE.BufferGeometry, minLength = 0.08, maxWidth = 0.0015, where?: (centre: THREE.Vector3) => boolean): THREE.BufferGeometry {
  const index = source.index, at = source.getAttribute('position');
  const triangles = index ? index.count / 3 : at.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  const keep: number[] = [];
  for (let t = 0; t < triangles; t++) {
    const corner = (k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);
    a.fromBufferAttribute(at, corner(0));
    b.fromBufferAttribute(at, corner(1));
    c.fromBufferAttribute(at, corner(2));
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
    // The width is the height over the longest side: twice the area over that side.
    if (longest > minLength && (2 * area) / longest < maxWidth && (!where || where(ab.copy(a).add(b).add(c).multiplyScalar(1 / 3)))) continue;
    keep.push(corner(0), corner(1), corner(2));
  }
  if (keep.length === triangles * 3) return source;
  const out = source.clone();
  if (index) out.setIndex(keep);
  else {
    // Without an index, copy the kept corners of every attribute.
    for (const name of Object.keys(source.attributes)) {
      const from = source.getAttribute(name) as THREE.BufferAttribute, size = from.itemSize;
      const data = new (from.array.constructor as new (n: number) => Float32Array)(keep.length * size);
      keep.forEach((corner, i) => { for (let k = 0; k < size; k++) data[i * size + k] = from.array[corner * size + k]; });
      out.setAttribute(name, new THREE.BufferAttribute(data, size, from.normalized));
    }
  }
  return out;
}
