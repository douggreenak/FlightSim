import type { LatLon } from '../nav/geo';

export interface Tile { z: number; x: number; y: number }

export const MIN_ZOOM = 8;
export const MAX_ZOOM = 15;
/** Finest elevation used (about 17 m a pixel in interior Alaska), to limit downloads. */
export const DEM_ZOOM = 12;

/**
 * The elevation tile used for a map tile: one covers at least 16, to limit downloads, or at least 4 for a `fine`
 * one (a mountain tile drawn with a finer mesh, see `segmentsFor`).
 */
export function demTile({ z, x, y }: Tile, fine = false): Tile {
  const shift = z - Math.min(DEM_ZOOM, z - (fine ? 1 : 2));
  return { z: z - shift, x: x >> shift, y: y >> shift };
}

export const tileKey = (t: Tile) => `${t.z}/${t.x}/${t.y}`;

/** Fractional Web Mercator tile coordinates. */
export function tileXY(p: LatLon, z: number) {
  const n = 2 ** z, r = (p.lat * Math.PI) / 180;
  return { x: ((p.lon + 180) / 360) * n, y: ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n };
}

/** Position at a fraction (u east, v south) of the way across a tile. */
export function tilePoint(t: Tile, u: number, v: number): LatLon {
  const n = 2 ** t.z;
  return {
    lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (t.y + v)) / n))) * 180) / Math.PI,
    lon: ((t.x + u) / n) * 360 - 180,
  };
}

export const tileWidthM = (t: Tile) => (40075016 * Math.cos((tilePoint(t, 0.5, 0.5).lat * Math.PI) / 180)) / 2 ** t.z;

export const children = ({ z, x, y }: Tile): Tile[] =>
  [0, 1].flatMap(dy => [0, 1].map(dx => ({ z: z + 1, x: x * 2 + dx, y: y * 2 + dy })));

/** Coarsest tiles covering the area around a position (a lower `zoom` reaches further, so that far ranges show). */
export function rootTiles(at: LatLon, zoom = MIN_ZOOM): Tile[] {
  const c = tileXY(at, zoom), x = Math.floor(c.x), y = Math.floor(c.y), n = 2 ** zoom;
  // The world wraps in longitude and ends at the poles.
  return [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => ({ z: zoom, x: (x + dx + n) % n, y: y + dy }))).filter(t => t.y >= 0 && t.y < n);
}

/** Metres from the aircraft to the nearest part of a tile, including height. */
export function tileDistanceM(t: Tile, at: LatLon, heightM: number): number {
  const c = tileXY(at, t.z), width = tileWidthM(t);
  const dx = Math.max(t.x - c.x, 0, c.x - t.x - 1), dy = Math.max(t.y - c.y, 0, c.y - t.y - 1);
  return Math.hypot(dx * width, dy * width, heightM);
}

/** Tiles of this height range (metres between the lowest and highest ground in them) count as mountains. */
export const MOUNTAIN_SPAN_M = 1200;
/** Mountain tiles split into finer ones no further than this zoom, and carry a finer mesh between these zooms. */
export const MOUNTAIN_MAX_ZOOM = 13, MOUNTAIN_MIN_ZOOM = 8;

/**
 * Whether a tile is close enough to be drawn as its four children. A `mountain` tile (see `MOUNTAIN_SPAN_M`) splits from
 * further off, since a ridge shows as a ridge only if its mesh is fine enough, and relief is what the eye reads at a distance.
 */
export const wantsSplit = (t: Tile, at: LatLon, heightM: number, detail = DETAIL.normal, mountain = false) =>
  t.z < (mountain ? Math.min(detail.maxZoom, MOUNTAIN_MAX_ZOOM) : detail.maxZoom) &&
  tileDistanceM(t, at, heightM) < tileWidthM(t) * detail.reach * (mountain ? alpineReach(t.z, detail) : 1);

/** How many times further off a mountain tile splits: more for the wide tiles, so that a far range gets a mesh fine enough to be seen. */
export const alpineReach = (z: number, detail = DETAIL.normal) => detail.alpine * Math.max(1, Math.min(2.5, 1 + (10 - z) * 0.5));

/** Mesh segments across a tile: finer on mountain tiles (a ridge needs the points), where the tier allows it. */
export const segmentsFor = (z: number, span: number, detail = DETAIL.normal) =>
  span >= MOUNTAIN_SPAN_M && z >= MOUNTAIN_MIN_ZOOM && z <= MOUNTAIN_MAX_ZOOM ? detail.rockSegments : 32;

/**
 * The graphics tiers. `lite` swaps the terrain shader for the lighter one, `shadowSize` is the sun's shadow map
 * (0 for none), `towns` whether buildings, bridges, landmarks and airfield detail are drawn (trees, grass and traffic follow
 * `scenery`), `canopy` the metres that a tier without `scenery` (Low) still draws a few cheap trees round the aircraft, as the tier's
 * cone layer with no shadows (0 for none; the tiers with `scenery` plant theirs by `reach` and have the canopy ring out to `RING_M`), and `msaa` whether the tier asks for multisampling when the page starts (a canvas cannot gain or lose it
 * later). Normal is the look the sim was built around; Low still keeps its colour, lighting, water and towns.
 * `rootZoom` is the zoom of the coarsest tiles (one lower reaches twice as far, so that the Alaska Range shows from Fairbanks),
 * `alpine` how many times further off mountain tiles split into finer ones, and `rockSegments` the mesh segments of a
 * mountain tile (32 is the plain mesh).
 * `aniso` is the anisotropic filtering of the ground's pictures (16 on High, down to 2 on Low; the card's own limit still applies).
 * `pixelRatio` is the most pixels per CSS pixel the tier draws (quality.ts `ratioFor` takes the lesser of it and the screen's own `devicePixelRatio`,
 * so a desktop is never drawn smaller than its screen up to that limit), and `lightRatio` the smaller one for phones and software drawing.
 * `tiles` is the most built tiles (each owns a picture and a mask in graphics memory) kept while they are not in view;
 * a tile in view is never dropped for a budget. `trees` is what the tier may spend on trees: instances drawn at once per
 * layer (near, with a shadow copy only for tiles within `shadowM` metres along the ground, cones further off, stands of
 * cheap trees on the wider tiles) and `held`, trees kept for built tiles in memory.
 */
export const DETAIL = {
  low: { aniso: 2, rootZoom: 8, alpine: 1, rockSegments: 32, maxZoom: 13, reach: 0.7, pixelRatio: 1, lightRatio: 0.75, scenery: false, canopy: 1600, towns: true, sharp: false, lite: true, shadowSize: 0, msaa: false, tiles: 90, trees: { near: 0, shadow: 0, far: 6000, ring: 0, shadowM: 0, held: 40000 } },
  medium: { aniso: 4, rootZoom: 8, alpine: 1, rockSegments: 32, maxZoom: 14, reach: 0.85, pixelRatio: 1.25, lightRatio: 0.85, scenery: true, canopy: 0, towns: true, sharp: false, lite: true, shadowSize: 1024, msaa: false, tiles: 150, trees: { near: 6000, shadow: 3000, far: 24000, ring: 56000, shadowM: 120, held: 200000 } },
  normal: { aniso: 8, rootZoom: 7, alpine: 1.6, rockSegments: 48, maxZoom: MAX_ZOOM, reach: 1, pixelRatio: 1.5, lightRatio: 1, scenery: true, canopy: 0, towns: true, sharp: true, lite: false, shadowSize: 2048, msaa: true, tiles: 220, trees: { near: 12000, shadow: 6000, far: 40000, ring: 90000, shadowM: 200, held: 320000 } },
  high: { aniso: 16, rootZoom: 7, alpine: 2.2, rockSegments: 64, maxZoom: MAX_ZOOM, reach: 1.6, pixelRatio: 2, lightRatio: 1.5, scenery: true, canopy: 0, towns: true, sharp: true, lite: false, shadowSize: 2048, msaa: true, tiles: 360, trees: { near: 20000, shadow: 10000, far: 70000, ring: 120000, shadowM: 300, held: 520000 } },
};
export type Detail = typeof DETAIL.normal;

/**
 * A tier's detail with the tree budgets thinned while the frame-rate watch is shedding (level 2 and up): trees are drawn
 * each frame from these numbers, so no tile is rebuilt. Everything that decides how a tile is built stays as it was.
 */
export function shedDetail(d: Detail, level: number): Detail {
  if (level < 2) return d;
  const k = level >= 3 ? 0.4 : 0.6, t = d.trees;
  return { ...d, trees: { ...t, near: Math.round(t.near * k), shadow: Math.round(t.shadow * k), far: Math.round(t.far * k), ring: Math.round(t.ring * k), shadowM: Math.round(t.shadowM * k) } };
}

/** Terrarium encoding, in metres. */
export const decodeHeight = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;
