/**
 * The jobs that may run off the main thread. Each is a pure function of its input (numbers and typed arrays in, typed arrays
 * out), so that the same code runs in a worker (worker.ts) and, when there is no worker, inline (pool.ts). Nothing here may
 * touch the DOM, three.js or any state of the page: a worker has none of it. The flight model is not one of them and never waits for one.
 */
import { bearingTrue, distanceNm, type LatLon } from '../nav/geo';
import { relief } from '../terrain/relief';
import { tilePoint, tileWidthM, tileXY, type Tile } from '../terrain/tiles';
import { treeSpots, type Spot } from '../terrain/forest';
import { shoreField } from '../terrain/water';
import type { Slice } from '../terrain/vegetation';
import { landDetailBytes } from '../terrain/landDetailField';
import { noiseBytes } from '../terrain/noiseField';
import { puffPixels } from '../cloudPuffs';

/** The lattice of a tile's mesh: one extra ring all round the mesh hangs down to hide seams, and one more ring beyond that is read for the edge normals. */
export const latticeSide = (segments: number) => segments + 3;

/** Metres east and south of an origin (x east, z south, as the scene's axes): what `local` in scene.ts gives. */
export function localXZ(origin: LatLon, p: LatLon): [number, number] {
  const d = distanceNm(origin, p) * 1852, b = (bearingTrue(origin, p) * Math.PI) / 180;
  return [d * Math.sin(b), -d * Math.cos(b)];
}

export interface LatticeJob {
  tile: Tile;
  /** The scene's origin: with it the job also works out where each mesh vertex is (a page's `local()` for thousands of points, which is trig). */
  origin?: LatLon;
  /** Mesh segments across the tile (32 on plain ground, more on mountains). */
  segments: number;
  /** The elevation tile (256 x 256 metres of height) the tile's ground is read from. */
  dem: { tile: Tile; heights: Float32Array };
}
export interface LatticeResult {
  /** Ground height (metres) at each lattice point, (segments + 3) squared, row by row from the tile's north edge; the point at index a (-1 to segments + 1) is at a / segments across. Elevation plus relief, before any runway levelling. */
  heights: Float32Array;
  /** The surface normal (x, y, z) of each mesh vertex of the (segments + 3) squared mesh, ready to upload. */
  normals: Float32Array;
  /** Only with an origin: the latitude and longitude of each mesh vertex (the (segments + 3) squared mesh, edges clamped to the tile), and its metres east and south of the tile's centre. */
  lat?: Float64Array;
  lon?: Float64Array;
  x?: Float32Array;
  z?: Float32Array;
}

/** Bilinear height in metres from one elevation tile, held at its edge (the same as `elevation.sample` in terrain/source.ts). */
export function sampleDem(tile: Tile, heights: Float32Array, p: LatLon): number {
  const xy = tileXY(p, tile.z);
  const x = Math.max(0, Math.min(255, (xy.x - tile.x) * 256 - 0.5));
  const y = Math.max(0, Math.min(255, (xy.y - tile.y) * 256 - 0.5));
  const x0 = Math.min(254, Math.floor(x)), y0 = Math.min(254, Math.floor(y)), i = y0 * 256 + x0;
  const fx = x - x0, fy = y - y0;
  return (heights[i] * (1 - fx) + heights[i + 1] * fx) * (1 - fy) + (heights[i + 256] * (1 - fx) + heights[i + 257] * fx) * fy;
}

/**
 * Ground height and normals of a terrain tile's mesh. The old code worked out the ground five times for each vertex (the point
 * and its four neighbours for the normal); every one of those is a point of one lattice, so it is worked out once, which is
 * a fifth of the work before any thread is involved.
 */
export function tileLattice({ tile, segments, dem, origin }: LatticeJob): LatticeResult {
  const side = latticeSide(segments), step = tileWidthM(tile) / segments;
  const around = (p: LatLon) => sampleDem(dem.tile, dem.heights, p);
  const heights = new Float32Array(side * side);
  for (let b = 0; b < side; b++) {
    for (let a = 0; a < side; a++) {
      const p = tilePoint(tile, (a - 1) / segments, (b - 1) / segments), h = around(p);
      heights[b * side + a] = h + relief(p, h, step, around);
    }
  }
  const normals = new Float32Array(side * side * 3);
  // Mesh vertex i sits at lattice index clamp(i - 1, 0, segments) (the outer ring repeats the edge, lowered by the caller); its neighbours are one lattice step either side.
  const at = (i: number) => Math.max(0, Math.min(segments, i - 1)) + 1;
  for (let j = 0; j < side; j++) {
    const lj = at(j);
    for (let i = 0; i < side; i++) {
      const li = at(i), k = (j * side + i) * 3;
      const nx = (heights[lj * side + li - 1] - heights[lj * side + li + 1]) / (2 * step);
      const nz = (heights[(lj - 1) * side + li] - heights[(lj + 1) * side + li]) / (2 * step);
      const len = Math.hypot(nx, 1, nz);
      normals[k] = nx / len; normals[k + 1] = 1 / len; normals[k + 2] = nz / len;
    }
  }
  if (!origin) return { heights, normals };
  const lat = new Float64Array(side * side), lon = new Float64Array(side * side), x = new Float32Array(side * side), z = new Float32Array(side * side);
  const centre = tilePoint(tile, 0.5, 0.5), [cx, cz] = localXZ(origin, centre);
  for (let j = 0; j < side; j++) {
    const v = Math.max(0, Math.min(1, (j - 1) / segments));
    for (let i = 0; i < side; i++) {
      const u = Math.max(0, Math.min(1, (i - 1) / segments)), p = tilePoint(tile, u, v), k = j * side + i, [px, pz] = localXZ(origin, p);
      lat[k] = p.lat; lon[k] = p.lon; x[k] = px - cx; z[k] = pz - cz;
    }
  }
  return { heights, normals, lat, lon, x, z };
}

/** Index in `LatticeResult.heights` of mesh vertex (i, j): the ground under it (before levelling). */
export const latticeIndex = (segments: number, i: number, j: number) => {
  const side = latticeSide(segments), at = (n: number) => Math.max(0, Math.min(segments, n - 1)) + 1;
  return at(j) * side + at(i);
};

export interface SpotsJob {
  /** The tile's picture as a `grid` squared RGBA copy, top row north. */
  rgba: Uint8ClampedArray;
  slice: Slice | null;
  grid: number;
  undergrowth: boolean;
  /** Whether trees also come in the variants (young spruce, aspen, cottonwood, tamarack); the default is the four data species only. */
  varied?: boolean;
}
/** Tree spots packed five numbers each (u, v, species, height, tone), so that they cross the thread boundary as one array. */
export const SPOT_STRIDE = 5;
export function packSpots(spots: Spot[]): Float32Array {
  const out = new Float32Array(spots.length * SPOT_STRIDE);
  spots.forEach((s, i) => out.set([s.u, s.v, s.species, s.height, s.tone], i * SPOT_STRIDE));
  return out;
}
export function unpackSpots(packed: Float32Array): Spot[] {
  const out: Spot[] = [];
  for (let i = 0; i + SPOT_STRIDE <= packed.length; i += SPOT_STRIDE) out.push({ u: packed[i], v: packed[i + 1], species: packed[i + 2], height: packed[i + 3], tone: packed[i + 4] });
  return out;
}
export const plantSpots = (job: SpotsJob): Float32Array => packSpots(treeSpots(job.rgba, 0, job.slice, job.grid, job.undergrowth, job.varied));

/** The tile's map mask as read from its canvas (RGBA; the water is in the red channel), its width in pixels and the tile's width in metres. */
export interface ShoreJob { rgba: Uint8ClampedArray; width: number; tileM: number }

/** Every kind of job: its input, its output. */
export interface JobTypes {
  lattice: { in: LatticeJob; out: LatticeResult };
  spots: { in: SpotsJob; out: Float32Array };
  shore: { in: ShoreJob; out: Uint8Array | null };
  /** The ground's land-cover detail texture (RGBA bytes, `size` squared). */
  landDetail: { in: { size: number }; out: Uint8Array };
  /** The grey tiling noise texture (RGBA bytes). */
  noise: { in: { size: number; coarsest: number }; out: Uint8Array };
  /** The eight cloud puff pictures side by side (RGBA bytes); `rich` for the lit kind. */
  puffs: { in: { rich: boolean }; out: Uint8Array };
}
export type JobKind = keyof JobTypes;

const handlers: { [K in JobKind]: (input: JobTypes[K]['in']) => JobTypes[K]['out'] } = {
  lattice: tileLattice,
  spots: plantSpots,
  landDetail: ({ size }) => landDetailBytes(size),
  noise: ({ size, coarsest }) => noiseBytes(size, coarsest),
  puffs: ({ rich }) => puffPixels(rich),
  shore: ({ rgba, width, tileM }) => {
    const red = new Uint8Array(rgba.length >> 2);
    for (let i = 0; i < red.length; i++) red[i] = rgba[i * 4];
    return shoreField(red, width, tileM);
  },
};

/** Runs a job here and now. */
export const runJob = <K extends JobKind>(kind: K, input: JobTypes[K]['in']): JobTypes[K]['out'] => handlers[kind](input);

/** The buffers of a result that may be handed over rather than copied. */
export function transferables(kind: JobKind, out: unknown): Transferable[] {
  if (!out) return [];
  if (kind === 'lattice') { const r = out as LatticeResult; return [r.heights, r.normals, r.lat, r.lon, r.x, r.z].filter((a): a is NonNullable<typeof a> => !!a).map(a => a.buffer); }
  return [(out as Float32Array | Uint8Array).buffer];
}

/** Job messages between the page and a worker. */
export interface Request { id: number; kind: JobKind; input: unknown }
export type Reply = { id: number; ok: true; output: unknown } | { id: number; ok: false; error: string };
