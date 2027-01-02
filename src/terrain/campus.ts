import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';
import { MEMBRANE_GLSL } from './roofGlsl';
import { ribbonTriangles } from './ribbon';

/** A university building with its real outline from OpenStreetMap: [lat, lon, lat, lon, ...]. */
export interface CampusBuilding {
  name: string; kind: string; levels: number; ring: number[];
  /** Wall and roof colour as mapped in OpenStreetMap (`building:colour`, `roof:colour`: a colour name or #rrggbb), and `roof:shape`; only where tagged. */
  colour?: string; roofColour?: string; roofShape?: string;
}

const SHOW_NM = 3.5, WALL_M = 12.8;

/** Is the point inside the box round the building (a little roomy), which is where the plain box of the same building stood? */
export function nearCampus(list: CampusBuilding[], lat: number, lon: number, margin = 3) {
  const dLat = margin / 111320;
  return list.some(({ ring }) => {
    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      south = Math.min(south, ring[i]); north = Math.max(north, ring[i]);
      west = Math.min(west, ring[i + 1]); east = Math.max(east, ring[i + 1]);
    }
    const dLon = dLat / Math.cos((lat * Math.PI) / 180);
    return lat > south - dLat && lat < north + dLat && lon > west - dLon && lon < east + dLon;
  });
}

/** How tall a building is: its floors if the map says, otherwise a guess from what it is. */
export function heightOf(b: CampusBuilding) {
  if (b.levels > 0) return b.levels * 3.5 + 1;
  if (/museum of the north/i.test(b.name)) return 19;
  if (/library/i.test(b.name)) return 15;
  return b.kind === 'dormitory' ? 14 : b.kind === 'university' ? 12 : 9;
}

/**
 * Boxes a landmark carries on its roof, in metres from the middle of the building at roof level: [x, y (up), z, width, height, depth, colour].
 * The Geophysical Institute (the Elvey Building) has a lift and stair tower, a radio mast with cross arms, an auroral dome and a dish.
 */
export function roofLandmark(name: string): [number, number, number, number, number, number, string][] {
  if (!/elvey/i.test(name)) return [];
  return [
    [-3, 2, 2, 7, 4, 6, '#b8bcbf'], // the lift and stair tower
    [4, 9, -2, 0.7, 18, 0.7, '#d9dcde'], // the mast
    [4, 12, -2, 5, 0.3, 0.3, '#d9dcde'],
    [4, 16, -2, 3.4, 0.3, 0.3, '#d9dcde'],
    [4, 19.1, -2, 0.5, 0.5, 0.5, '#c23a2e'], // the aviation lamp's housing
    [-7, 1.6, -4, 3.4, 3.2, 3.4, '#e6e8ea'], // the dome of an all-sky camera
    [2, 0.8, -6, 2.6, 1.6, 2.6, '#cfd3d6'], // a dish's mount
  ];
}

/** A colour from an OpenStreetMap tag (a name or #rrggbb), or null when it is missing or not one. */
export function tagColour(value: string | undefined): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return '#' + [...v.slice(1)].map(c => c + c).join('');
  // The names OpenStreetMap asks for, as a painter would mix them.
  const names: Record<string, string> = {
    white: '#e8e6e0', grey: '#9a9c9e', gray: '#9a9c9e', silver: '#b4b8bb', black: '#3a3c3e', beige: '#d2c6a8', cream: '#e3dcc2', tan: '#b69f7c',
    brown: '#7a5a46', red: '#9a4438', maroon: '#743a3a', orange: '#c9803e', yellow: '#d4be62', green: '#5f7a5a', blue: '#587995', teal: '#4f7c80',
    darkgrey: '#6b6e71', darkgray: '#6b6e71', lightgrey: '#c0c2c4', lightgray: '#c0c2c4', brick: '#94604f', sand: '#cdbd98',
  };
  return names[v] ?? null;
}

/** The four faces a wall can wear: punched windows, ribbon glazing in bands, curtain wall, and brick with tall slits. */
export const FACADES = ['punched', 'ribbon', 'curtain', 'slits'] as const;
export type Facade = (typeof FACADES)[number];

const sumOf = (text: string) => {
  let sum = 0;
  for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) >>> 0;
  return sum;
};

/** Which face a campus building wears: science and office blocks glass, halls and dormitories brick and punched windows, the rest by name. */
export function facadeOf(b: Pick<CampusBuilding, 'name' | 'kind'>): Facade {
  const n = b.name;
  if (/museum of the north/i.test(n)) return 'ribbon';
  if (/elvey|geophysical|akasofu|irving|reichardt|duckering|arctic health|engineering|science|research|institute|center for|usibelli|murie|o'neill/i.test(n)) return ['curtain', 'ribbon', 'curtain'][sumOf(n) % 3] as Facade;
  if (b.kind === 'dormitory' || /hall$|residence|bunnell|eielson|constitution|signer|wickersham|stuart|walsh|skarland|west ridge/i.test(n)) return ['slits', 'punched', 'slits'][sumOf(n) % 3] as Facade;
  if (/library|patty|recreation|arena|gym|commons|student|fine arts|regents/i.test(n)) return 'ribbon';
  return FACADES[sumOf(n) % FACADES.length];
}

/** Whether a point (metres east, south) lies inside an outline. */
export function insideOutline(points: readonly (readonly [number, number])[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i], [xj, zj] = points[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * What stands on a campus building's roof besides the landmarks': a lift and stair head, air handlers and a vent stack or two,
 * a few each, by the size and height of the building, each box inside the outline and away from its edge. In metres from the
 * outline's origin and roof level: [x, y (up), z, width, height, depth, colour, turn (radians)].
 */
export function roofLifts(b: Pick<CampusBuilding, 'name' | 'levels'>, points: readonly (readonly [number, number])[], seed = sumOf(b.name)): [number, number, number, number, number, number, string, number][] {
  const area = areaOf(points);
  if (points.length < 3 || area < 220) return [];
  const f = frameOf(points), c = Math.cos(f.angle), s = Math.sin(f.angle), length = f.u1 - f.u0, span = f.v1 - f.v0;
  const out: [number, number, number, number, number, number, string, number][] = [];
  let state = seed || 1;
  const rnd = () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296;
  const n = Math.min(5, 1 + Math.floor(area / 900) + (b.levels >= 3 ? 1 : 0));
  const greys = ['#b8bcbf', '#9ea3a7', '#c9ccce', '#7f8488', '#a9a090'];
  for (let k = 0; k < n * 6 && out.length < n; k++) {
    const w = 2.5 + 3.5 * rnd(), d = 2 + 3 * rnd(), h = k === 0 ? 2.6 + 0.8 * rnd() : 1.1 + 1.6 * rnd();
    const u = f.u0 + length * (0.15 + 0.7 * rnd()), v = f.v0 + span * (0.2 + 0.6 * rnd());
    // The box and its corners are all on the roof.
    const ok = [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([sx, sz]) => insideOutline(points, (u + sx * (w / 2 + 1)) * c - (v + sz * (d / 2 + 1)) * s, (u + sx * (w / 2 + 1)) * s + (v + sz * (d / 2 + 1)) * c));
    if (!ok) continue;
    out.push([u * c - v * s, h / 2, u * s + v * c, w, h, d, greys[Math.floor(rnd() * greys.length)], f.angle]);
  }
  return out;
}

/** A roof's tint over the roofs' grey, when the map gives none: dormitories and pitched roofs in muted red and green metal, the rest in a few tar, gravel and membrane tones. */
export function roofTone(b: Pick<CampusBuilding, 'name' | 'kind'>): string {
  // The Museum's peaks stay white.
  if (/museum of the north/i.test(b.name)) return '#ffffff';
  if (b.kind === 'dormitory') return '#e2b9a8';
  return ['#ffffff', '#ddd2c4', '#c6d2c8', '#cbc8d4', '#e6d6bf', '#b9c0c8'][sumOf(b.name) % 6];
}

/** Brick for the older halls, pale concrete for the rest, a few of them tinted. */
export function paintOf(b: CampusBuilding) {
  const mapped = tagColour(b.colour);
  if (mapped) return mapped;
  if (/museum of the north/i.test(b.name)) return '#d4dade';
  if (/eielson|bunnell building|duckering|constitution|signer|wickersham|stuart|walsh/i.test(b.name)) return '#94604f';
  const palette = ['#b9b4a8', '#a9aeb1', '#c4b8a0', '#d6d3ca', '#8d9aa3', '#b09a86'];
  let sum = 0;
  for (const c of b.name) sum = (sum * 31 + c.charCodeAt(0)) >>> 0;
  return palette[sum % palette.length];
}

/**
 * The walls and flat roof of an outline given in metres (x east, z south), standing on ground
 * at these heights (one per corner, relative to the building's origin), roof at roofY.
 * Positions, normals, UVs and indices, walls first.
 */
export function extrude(points: [number, number][], ground: number[], roofY: number) {
  const n = points.length;
  let signed = 0;
  for (let i = 0; i < n; i++) {
    const [ax, az] = points[i], [bx, bz] = points[(i + 1) % n];
    signed += ax * bz - bx * az;
  }
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  let along = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, [ax, az] = points[i], [bx, bz] = points[j];
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    // Outward is to the right of the way round when the outline runs one way, to the left when the other.
    const sign = signed > 0 ? 1 : -1, nx = (dz / length) * sign, nz = (-dx / length) * sign;
    const base = position.length / 3;
    position.push(ax, ground[i], az, bx, ground[j], bz, bx, roofY, bz, ax, roofY, az);
    for (let k = 0; k < 4; k++) normal.push(nx, 0, nz);
    const u0 = along / WALL_M, u1 = (along + length) / WALL_M;
    // Floors count up from the building's origin, so that they line up from one corner to the next.
    uv.push(u0, ground[i] / WALL_M, u1, ground[j] / WALL_M, u1, roofY / WALL_M, u0, roofY / WALL_M);
    // Counter-clockwise seen from outside.
    const outwards = new THREE.Vector3(nx, 0, nz);
    const a = new THREE.Vector3(ax, ground[i], az), b = new THREE.Vector3(bx, ground[j], bz), c = new THREE.Vector3(bx, roofY, bz);
    const facing = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).dot(outwards);
    if (facing > 0) index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else index.push(base, base + 2, base + 1, base, base + 3, base + 2);
    along += length;
  }
  const walls = index.length;
  const first = position.length / 3;
  for (const [x, z] of points) {
    position.push(x, roofY, z);
    normal.push(0, 1, 0);
    uv.push(0.5, 0.5);
  }
  const triangles = THREE.ShapeUtils.triangulateShape(points.map(([x, z]) => new THREE.Vector2(x, z)), []);
  for (const [p, q, r] of triangles) {
    // Up is the front.
    const turn = (points[q][0] - points[p][0]) * (points[r][1] - points[p][1]) - (points[q][1] - points[p][1]) * (points[r][0] - points[p][0]);
    if (turn < 0) index.push(first + p, first + q, first + r);
    else index.push(first + p, first + r, first + q);
  }
  return { position, normal, uv, index, walls };
}

/** The roof a campus building wears over its flat top: none, a hip or gable, or the Museum of the North's row of white peaks. */
export type RoofPlan = { kind: 'flat' } | { kind: 'gable' | 'hip' | 'peaks'; rise: number };

/** The area of an outline in square metres. */
export function areaOf(points: readonly (readonly [number, number])[]) {
  let sum = 0;
  points.forEach(([ax, az], i) => {
    const [bx, bz] = points[(i + 1) % points.length];
    sum += ax * bz - bx * az;
  });
  return Math.abs(sum) / 2;
}

/** The direction of the longest wall (radians, x east, z south) and the extents of the outline along it and across it. */
export function frameOf(points: readonly (readonly [number, number])[]) {
  let long = 0, angle = 0;
  points.forEach(([x, z], i) => {
    const [nx, nz] = points[(i + 1) % points.length], length = Math.hypot(nx - x, nz - z);
    if (length > long) { long = length; angle = Math.atan2(nz - z, nx - x); }
  });
  const c = Math.cos(angle), s = Math.sin(angle);
  const u = points.map(([x, z]) => x * c + z * s), v = points.map(([x, z]) => -x * s + z * c);
  return { angle, u0: Math.min(...u), u1: Math.max(...u), v0: Math.min(...v), v1: Math.max(...v) };
}

/**
 * Which roof a building has, from its name, kind and shape. Roofs sit inside the box round the
 * outline, so only buildings that nearly fill it get one; the others stay flat.
 */
export function roofPlan(b: Pick<CampusBuilding, 'name' | 'kind'>, points: readonly (readonly [number, number])[]): RoofPlan {
  if (points.length < 3) return { kind: 'flat' };
  const f = frameOf(points), length = f.u1 - f.u0, span = f.v1 - f.v0;
  const fill = areaOf(points) / Math.max(1, length * span);
  if (Math.min(length, span) < 8) return { kind: 'flat' };
  if (/museum of the north/i.test(b.name)) return fill > 0.55 ? { kind: 'peaks', rise: 6 } : { kind: 'flat' };
  // The Patty Center's gymnasium and pool hall sit under a low gable, though its outline is not a tidy rectangle.
  if (/patty center/i.test(b.name)) return fill > 0.7 ? { kind: 'gable', rise: Math.min(span * 0.1, 4.5) } : { kind: 'flat' };
  if (fill < 0.8) return { kind: 'flat' };
  if (b.kind === 'dormitory') return { kind: 'hip', rise: Math.min(span * 0.2, 3.2) };
  if (/ice arena|recreation center|high school|hutchison/i.test(b.name)) return { kind: 'gable', rise: Math.min(span * 0.12, 4) };
  return { kind: 'flat' };
}

/**
 * The faces of a roof over the outline's box, standing at height y0, as positions, normals and indices
 * (to be appended after a building's other faces; `first` is the number of vertices already there).
 * A gable's ridge runs along the long side; peaks are gables across it, side by side, rising and falling.
 */
export function roofFaces(plan: RoofPlan, points: readonly (readonly [number, number])[], y0: number, first: number) {
  const position: number[] = [], normal: number[] = [], index: number[] = [];
  if (plan.kind === 'flat') return { position, normal, index };
  const f = frameOf(points);
  const face = (corners: [number, number, number][], inside: [number, number, number]) => {
    const [a, b, c] = corners.map(p => new THREE.Vector3(...p));
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    // Away from the heart of the roof.
    const away = a.clone().sub(new THREE.Vector3(...inside));
    const flip = n.dot(away) < 0;
    const base = first + position.length / 3;
    for (const p of corners) {
      position.push(...p);
      normal.push(flip ? -n.x : n.x, flip ? -n.y : n.y, flip ? -n.z : n.z);
    }
    // Counter-clockwise seen from outside: the cross product of the first two edges points out.
    const order = flip ? [0, 2, 1] : [0, 1, 2];
    index.push(...order.map(k => base + k));
    if (corners.length === 4) index.push(...(flip ? [0, 3, 2] : [0, 2, 3]).map(k => base + k));
  };
  /** One prism, its ridge along `angle`, over the rectangle centred (cu, cv) in the outline's frame. */
  const prism = (cu: number, cv: number, run: number, span: number, rise: number, hip: boolean, turned: boolean) => {
    const c = Math.cos(f.angle), s = Math.sin(f.angle);
    // (a, b) are the ridge's axis and the way across it; a is u or v in the outline's frame.
    const at = (a: number, b: number, y: number): [number, number, number] => {
      const u = turned ? cu + b : cu + a, v = turned ? cv + a : cv + b;
      return [u * c - v * s, y, u * s + v * c];
    };
    const r = run / 2, w = span / 2, inset = hip ? Math.min(w, r * 0.9) : 0, top = y0 + rise;
    const e1 = at(-r, -w, y0), e2 = at(r, -w, y0), e3 = at(r, w, y0), e4 = at(-r, w, y0);
    const r1 = at(-r + inset, 0, top), r2 = at(r - inset, 0, top);
    const heart = at(0, 0, y0 + rise * 0.3);
    face([e1, e2, r2, r1], heart);
    face([e3, e4, r1, r2], heart);
    face([e4, e1, r1], heart);
    face([e2, e3, r2], heart);
  };
  const length = f.u1 - f.u0, span = f.v1 - f.v0, mu = (f.u0 + f.u1) / 2, mv = (f.v0 + f.v1) / 2;
  if (plan.kind === 'peaks') {
    // Three peaks across the long side, the middle one the tallest.
    const n = 3, each = length / n, heights = [0.75, 1, 0.85];
    for (let k = 0; k < n; k++) prism(f.u0 + each * (k + 0.5), mv, span * 0.94, each * 0.98, plan.rise * heights[k], false, true);
  } else {
    prism(mu, mv, length + 0.6, span + 0.6, plan.rise, plan.kind === 'hip', false);
  }
  return { position, normal, index };
}

/** A park with its outline and the footpaths across it, from `public/data/campus-park.json`: [lat, lon, lat, lon, ...]. */
export interface CampusPark {
  name: string; ring: number[];
  paths: { paved: boolean; w: number; line: number[] }[];
}

/** How far a point is from an outline (metres), the nearest of its edges. */
export function edgeDistance(points: readonly (readonly [number, number])[], x: number, z: number) {
  let best = Infinity;
  points.forEach(([ax, az], i) => {
    const [bx, bz] = points[(i + 1) % points.length];
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
  });
  return best;
}

/**
 * A lawn over an outline as a grid of `step` metres: the corners of the cells that touch it, each with an opacity that is 0 on and
 * outside the edge and rises to 1 by `fade` metres inside, so that a rough grid has no hard edge. `x` and `z` are metres in the
 * outline's own frame; `index` are triangles. Nothing for an outline of fewer than three corners.
 */
export function lawnGrid(points: readonly (readonly [number, number])[], step = 6, fade = 10) {
  const out = { x: [] as number[], z: [] as number[], alpha: [] as number[], index: [] as number[] };
  if (points.length < 3) return out;
  const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
  const x0 = Math.floor(Math.min(...xs) / step) * step, z0 = Math.floor(Math.min(...zs) / step) * step;
  const nx = Math.ceil((Math.max(...xs) - x0) / step), nz = Math.ceil((Math.max(...zs) - z0) / step);
  const at = (i: number, j: number) => {
    const x = x0 + i * step, z = z0 + j * step;
    return insideOutline(points, x, z) ? Math.min(1, edgeDistance(points, x, z) / fade) : 0;
  };
  const grid: number[][] = [];
  for (let j = 0; j <= nz; j++) { grid.push([]); for (let i = 0; i <= nx; i++) grid[j].push(at(i, j)); }
  const id = new Map<number, number>();
  const vertex = (i: number, j: number) => {
    const key = j * (nx + 1) + i;
    let v = id.get(key);
    if (v === undefined) {
      v = out.x.length;
      id.set(key, v);
      out.x.push(x0 + i * step); out.z.push(z0 + j * step); out.alpha.push(grid[j][i]);
    }
    return v;
  };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (!(grid[j][i] + grid[j][i + 1] + grid[j + 1][i] + grid[j + 1][i + 1] > 0)) continue;
      const a = vertex(i, j), b = vertex(i + 1, j), c = vertex(i + 1, j + 1), d = vertex(i, j + 1);
      // Up is the front (x east, z south: a, d, c runs counter-clockwise seen from above).
      out.index.push(a, d, c, a, c, b);
    }
  }
  return out;
}

/** A path as points no further apart than `every` metres (so that each rides the ground), from [x, z] corners. */
export function densify(line: readonly (readonly [number, number])[], every = 5): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i], [bx, bz] = line[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / every));
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  if (line.length) out.push([line[line.length - 1][0], line[line.length - 1][1]]);
  return out;
}

/** The colour of a lawn of mown grass, and of paved walks and dirt tracks. */
const LAWN = '#4a6330', WALK = '#b8b4aa', TRACK = '#8a7a62';

/** Draws the bigger campus buildings of the University of Alaska Fairbanks to their real outlines, a few at a time. */
export function createCampus(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, shadows: Shadows) {
  const group = new THREE.Group();
  const buildings: { b: CampusBuilding; centre: LatLon; mesh?: THREE.Object3D[] }[] = [];
  const night = { value: 0 };
  const parks: { park: CampusPark; centre: LatLon; mesh?: THREE.Object3D[] }[] = [];

  // The facade atlas: one tiling sheet of 12.8 m square (four floors) for each face a wall can wear, with its lit windows for the night.
  // Each face is its own material of the same mesh, so there is no extra draw and no seam between cells of one picture.
  let sheets: Record<Facade, { lit: THREE.CanvasTexture; day: THREE.CanvasTexture }> | undefined;
  function facadeSheets() {
    if (sheets) return sheets;
    const size = 512, floor = size / 4;
    const make = (c: HTMLCanvasElement) => {
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    };
    const build = (facade: Facade, seed0: number) => {
      const day = document.createElement('canvas'), lit = document.createElement('canvas');
      day.width = day.height = lit.width = lit.height = size;
      const d = day.getContext('2d')!, l = lit.getContext('2d')!;
      // The wall is white here: the building's own colour multiplies it.
      d.fillStyle = '#fff';
      d.fillRect(0, 0, size, size);
      l.fillStyle = '#000';
      l.fillRect(0, 0, size, size);
      let seed = seed0;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const glass = (x: number, y: number, w: number, h: number, tint: [number, number, number], litChance: number, frame: string | null, pad = 3) => {
        if (frame) { d.fillStyle = frame; d.fillRect(x - pad, y - pad, w + pad * 2, h + pad * 2); }
        const sky = random();
        d.fillStyle = `rgb(${tint[0] + sky * 40},${tint[1] + sky * 50},${tint[2] + sky * 60})`;
        d.fillRect(x, y, w, h);
        // A paler streak on some panes, as the sky shows in glass.
        if (random() < 0.3) { d.fillStyle = 'rgba(190,210,230,0.22)'; d.fillRect(x, y, w, h * 0.35); }
        if (random() < litChance) {
          l.fillStyle = `rgb(255,${170 + random() * 40},${90 + random() * 50})`;
          l.fillRect(x, y, w, h);
        }
      };
      for (let fl = 0; fl < 4; fl++) {
        const y0 = fl * floor;
        if (facade === 'punched') {
          for (let i = 0; i < 4; i++) {
            const cell = size / 4;
            for (let k = 0; k < 3; k++) glass(i * cell + cell * (0.07 + k * 0.31), y0 + floor * 0.27, cell * 0.22, floor * 0.46, [24, 36, 56], 0.4, '#e8e8e8');
          }
        } else if (facade === 'ribbon') {
          // A grey spandrel panel, then a band of glass cut by mullions every 2 m.
          d.fillStyle = '#cfcfcf';
          d.fillRect(0, y0, size, floor * 0.3);
          d.fillStyle = '#f2f2f2';
          d.fillRect(0, y0 + floor * 0.3, size, 3);
          for (let i = 0; i < 8; i++) glass(i * 64 + 2, y0 + floor * 0.34, 60, floor * 0.6, [26, 40, 60], 0.45, null, 0);
        } else if (facade === 'curtain') {
          // Tall panes of tinted glass, a dark spandrel at each floor line and thin pale mullions.
          for (let i = 0; i < 8; i++) glass(i * 64 + 2, y0 + 4, 60, floor * 0.68, [22, 48, 62], 0.35, null, 0);
          d.fillStyle = '#9aa3a8';
          d.fillRect(0, y0 + floor * 0.72 + 4, size, floor * 0.28 - 4);
          d.fillStyle = '#d5dade';
          for (let i = 0; i < 8; i++) d.fillRect(i * 64 - 1, y0, 3, floor);
        } else {
          // Brick with a tall narrow slit window to each bay, a lintel and a sill, and a band course at the floor line.
          d.fillStyle = '#dcdcdc';
          d.fillRect(0, y0, size, 4);
          for (let i = 0; i < 8; i++) {
            const x = i * 64 + 22;
            d.fillStyle = '#ececec';
            d.fillRect(x - 3, y0 + floor * 0.16 - 3, 26, 6);
            glass(x, y0 + floor * 0.2, 20, floor * 0.62, [28, 36, 52], 0.4, '#e8e8e8', 2);
          }
        }
      }
      return { day: make(day), lit: make(lit) };
    };
    return (sheets = { punched: build('punched', 7), ribbon: build('ribbon', 11), curtain: build('curtain', 13), slits: build('slits', 17) });
  }

  /** A wall material per face; all share the night glow and are given their pictures on first use. */
  const walls: Record<Facade, THREE.MeshLambertMaterial> = Object.fromEntries(
    FACADES.map(f => [f, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0 })]),
  ) as Record<Facade, THREE.MeshLambertMaterial>;
  const roofs = new THREE.MeshLambertMaterial({ vertexColors: true });
  // A flat roof is not one grey: patches of newer and older membrane, seams and a fine gravel grain, worked out from the place on the roof.
  roofs.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vRoofAt;\nvarying float vUpFace;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRoofAt = vec3(position.xz, fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291));
      vUpFace = normal.y;
    `);
    shader.fragmentShader = `
      varying vec3 vRoofAt;
      varying float vUpFace;
    ` + MEMBRANE_GLSL + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      if (vUpFace > 0.9) diffuseColor.rgb = membrane(vRoofAt.xy, vRoofAt.z, 1800.0, diffuseColor.rgb);
    `);
  };
  /** The Museum's white peaks: lit like the roofs, but pale all year and not tinted by snow cover. */
  const crowns = new THREE.MeshLambertMaterial({ vertexColors: true, color: '#e8ecef' });
  const trim = new THREE.MeshLambertMaterial();
  const bare = new THREE.Color('#7d8084');
  const snowy = new THREE.Color('#f4f8fc');

  function make(i: number) {
    const entry = buildings[i], { b } = entry;
    const heights: number[] = [];
    const corners: LatLon[] = [];
    for (let k = 0; k < b.ring.length; k += 2) corners.push({ lat: b.ring[k], lon: b.ring[k + 1] });
    for (const p of corners) {
      const h = heightAt(p);
      if (h === null) return undefined;
      heights.push(h);
    }
    const spots = corners.map(p => local(p));
    const origin = spots.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / spots.length);
    const low = Math.min(...heights);
    origin.setY(low);
    const outline = spots.map(p => [p.x - origin.x, p.z - origin.z] as [number, number]);
    const roofY = Math.max(...heights) - low + heightOf(b);
    const shape = extrude(outline, heights.map(h => h - low - 0.5), roofY);
    const plan = roofPlan(b, outline);
    // A hip or gable roof is more of the roof; the Museum's peaks are white, in a material of their own.
    const raised = roofFaces(plan, outline, roofY, shape.position.length / 3);
    shape.position.push(...raised.position);
    shape.normal.push(...raised.normal);
    for (let k = 0; k < raised.position.length / 3; k++) shape.uv.push(0.5, 0.5);
    const flatEnd = shape.index.length;
    shape.index.push(...raised.index);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(shape.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(shape.normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(shape.uv, 2));
    const colour = new THREE.Color(paintOf(b)), tint: number[] = [];
    const roofColour = new THREE.Color(tagColour(b.roofColour) ?? roofTone(b));
    const vertices = shape.position.length / 3, wallVertices = vertices - outline.length - raised.position.length / 3;
    for (let v = 0; v < vertices; v++) tint.push(...(v < wallVertices ? colour : roofColour).toArray());
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
    geometry.setIndex(shape.index);
    geometry.addGroup(0, shape.walls, 0);
    if (plan.kind === 'peaks') {
      geometry.addGroup(shape.walls, flatEnd - shape.walls, 1);
      geometry.addGroup(flatEnd, raised.index.length, 2);
    } else {
      geometry.addGroup(shape.walls, shape.index.length - shape.walls, 1);
    }
    geometry.computeBoundingSphere();
    const mesh = new THREE.InstancedMesh(geometry, [walls[facadeOf(b)], roofs, crowns], 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z));
    mesh.frustumCulled = true;
    const shade = shadows.of(mesh);
    shade.frustumCulled = false;
    // The landmarks' own roof structures (the mast), and on every other sizeable roof a lift head and air handlers.
    const extras: [number, number, number, number, number, number, string, number][] = roofLandmark(b.name).map(e => [...e, 0] as [number, number, number, number, number, number, string, number]);
    if (!extras.length && plan.kind === 'flat') extras.push(...roofLifts(b, outline).map(e => [e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7]] as typeof extras[number]));
    const landmark: THREE.Object3D[] = [];
    if (extras.length) {
      const box = new THREE.BoxGeometry(1, 1, 1);
      const top = new THREE.InstancedMesh(box, trim, extras.length);
      const up = new THREE.Vector3(0, 1, 0);
      extras.forEach(([x, y, z, w, h, d, c, turn], k) => {
        top.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(origin.x + x, origin.y + roofY + y, origin.z + z), new THREE.Quaternion().setFromAxisAngle(up, -turn), new THREE.Vector3(w, h, d)));
        top.setColorAt(k, new THREE.Color(c));
      });
      top.frustumCulled = false;
      landmark.push(top);
    }
    return [mesh, shade, ...landmark] as THREE.Object3D[];
  }

  /** Troth Yeddha' Park and the like: a mown lawn fading out at its edge and the footpaths across it, laid on the ground. */
  const lawnMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const walkMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  function makePark(i: number) {
    const { park } = parks[i];
    // The park's own flat frame: metres east (x) and south (z) of its middle. Each point is put on the map again to be placed and stood on the ground.
    const n = park.ring.length / 2;
    let lat0 = 0, lon0 = 0;
    for (let k = 0; k < park.ring.length; k += 2) { lat0 += park.ring[k] / n; lon0 += park.ring[k + 1] / n; }
    const kLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const frame = (lat: number, lon: number): [number, number] => [(lon - lon0) * kLon, -(lat - lat0) * 111320];
    const back = (x: number, z: number): LatLon => ({ lat: lat0 - z / 111320, lon: lon0 + x / kLon });
    const outline: [number, number][] = [];
    for (let k = 0; k < park.ring.length; k += 2) outline.push(frame(park.ring[k], park.ring[k + 1]));
    const grid = lawnGrid(outline);
    const position: number[] = [], colour: number[] = [];
    const green = new THREE.Color(LAWN);
    for (let k = 0; k < grid.x.length; k++) {
      const place = back(grid.x[k], grid.z[k]), h = heightAt(place);
      if (h === null) return undefined;
      const v = local(place);
      position.push(v.x, h + 0.2, v.z);
      colour.push(green.r, green.g, green.b, grid.alpha[k] * 0.7);
    }
    const lawn = new THREE.BufferGeometry();
    lawn.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    lawn.setAttribute('color', new THREE.Float32BufferAttribute(colour, 4));
    lawn.setIndex(grid.index);
    lawn.computeVertexNormals();
    // Footpaths: one ribbon each, its points riding the ground.
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    for (const path of park.paths) {
      const line: [number, number][] = [];
      for (let k = 0; k < path.line.length; k += 2) line.push(frame(path.line[k], path.line[k + 1]));
      const points: THREE.Vector3[] = [];
      for (const [x, z] of densify(line)) {
        const place = back(x, z), h = heightAt(place);
        if (h === null) return undefined;
        points.push(local(place).setY(h));
      }
      if (points.length < 2) continue;
      const c = new THREE.Color(path.paved ? WALK : TRACK);
      ribbonTriangles(points, points.map(() => path.w / 2), 0.25, v => {
        pos.push(v.x, v.y, v.z);
        col.push(c.r, c.g, c.b);
        return pos.length / 3 - 1;
      }, idx);
    }
    const parts: THREE.Object3D[] = [];
    const lawnMesh = new THREE.Mesh(lawn, lawnMaterial);
    lawnMesh.renderOrder = 1;
    lawnMesh.frustumCulled = false;
    parts.push(lawnMesh);
    if (idx.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const walks = new THREE.Mesh(g, walkMaterial);
      walks.renderOrder = 2;
      walks.frustumCulled = false;
      parts.push(walks);
    }
    return parts;
  }

  function clear() {
    for (const entry of parks) {
      if (entry.mesh) for (const part of entry.mesh) (part as THREE.Mesh).geometry?.dispose();
      entry.mesh = undefined;
    }
    for (const entry of buildings) {
      if (entry.mesh) for (const part of entry.mesh) (part as THREE.InstancedMesh).geometry?.dispose();
      entry.mesh = undefined;
    }
    group.clear();
  }

  let waiting = 0;
  return {
    group,
    get waiting() { return waiting; },
    load(list: CampusBuilding[]) {
      clear();
      buildings.length = 0;
      for (const b of list) {
        let lat = 0, lon = 0;
        for (let k = 0; k < b.ring.length; k += 2) { lat += b.ring[k]; lon += b.ring[k + 1]; }
        buildings.push({ b, centre: { lat: lat / (b.ring.length / 2), lon: lon / (b.ring.length / 2) } });
      }
    },
    /** Parks (Troth Yeddha' Park): an outline and the footpaths across it. */
    loadParks(list: CampusPark[]) {
      for (const entry of parks) if (entry.mesh) for (const part of entry.mesh) (part as THREE.Mesh).geometry?.dispose();
      group.remove(...parks.flatMap(e => e.mesh ?? []));
      parks.length = 0;
      for (const park of list) {
        let lat = 0, lon = 0;
        for (let k = 0; k < park.ring.length; k += 2) { lat += park.ring[k]; lon += park.ring[k + 1]; }
        parks.push({ park, centre: { lat: lat / (park.ring.length / 2), lon: lon / (park.ring.length / 2) } });
      }
    },
    /** Call when the origin of the world moves. */
    clear,
    /** Lights the windows as it gets dark; snow covers the roofs. */
    setConditions(daylight: number, snow: number) {
      night.value = Math.max(0, Math.min(1, (0.7 - daylight) * 2));
      for (const f of FACADES) walls[f].emissiveIntensity = night.value * 0.9;
      roofs.color.copy(bare).lerp(snowy, snow * 0.95);
      // Snow is lit by the whole sky, so it stays white under a low orange sun.
      roofs.emissive.setRGB(0.24, 0.26, 0.28).multiplyScalar(snow * (1 - night.value));
      crowns.emissive.setRGB(0.12, 0.13, 0.14).multiplyScalar(1 - night.value);
      // Under snow the lawn is gone and the walks are white; at night they are dark.
      lawnMaterial.opacity = 1 - 0.95 * snow;
      walkMaterial.color.setScalar(1 - 0.25 * night.value).lerp(snowy, snow * 0.9);
    },
    /** Call every frame. Builds at most one building each time. */
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      for (const entry of parks) {
        const near = Math.abs(entry.centre.lat - at.lat) < 0.1 && distanceNm(entry.centre, at) < SHOW_NM;
        if (near && !entry.mesh) {
          entry.mesh = makePark(parks.indexOf(entry));
          if (entry.mesh) group.add(...entry.mesh);
        }
        entry.mesh?.forEach(m => (m.visible = near));
      }
      if (!buildings.length) return;
      if (!walls.punched.map) {
        const all = facadeSheets();
        for (const f of FACADES) {
          walls[f].map = all[f].day;
          walls[f].emissiveMap = all[f].lit;
          walls[f].emissive.set('#ffffff');
          walls[f].needsUpdate = true;
        }
      }
      let built = false;
      waiting = 0;
      for (const entry of buildings) {
        const near = Math.abs(entry.centre.lat - at.lat) < 0.1 && distanceNm(entry.centre, at) < SHOW_NM;
        if (near && !entry.mesh) {
          waiting++;
          if (!built) {
            entry.mesh = make(buildings.indexOf(entry));
            if (entry.mesh) {
              group.add(...entry.mesh);
              built = true;
              waiting--;
            }
          }
        }
        entry.mesh?.forEach(m => (m.visible = near));
      }
    },
  };
}
