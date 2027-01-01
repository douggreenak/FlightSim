import type { LatLon } from '../nav/geo';
import { tilePoint, type Tile } from './tiles';

/**
 * Land cover and tree height in a few small rasters (made by tools/import_vegetation.py from NLCD 2016 and the
 * Meta / WRI canopy height map): a PNG for each block of 1 degree of latitude by 2 of longitude, 1024 x 1024
 * cells, north at the top. A byte is the group in its high four bits and the tree height in steps of 3 m in the low four.
 */
export const GROUP = {
  none: 0, water: 1, whiteSpruce: 2, blackSpruce: 3, birch: 4, poplar: 5, mixed: 6, shrub: 7, tundra: 8,
  fen: 9, barren: 10, ice: 11, developed: 12, cultivated: 13,
} as const;
export const GROUP_NAMES = ['none', 'water', 'white spruce', 'black spruce / bog forest', 'birch / aspen', 'poplar / floodplain',
  'mixed forest', 'shrub', 'tundra / grass', 'fen / sedge wetland', 'barren', 'snow and ice', 'developed', 'cultivated'];
export const HEIGHT_STEP = 3;

/** Groups with trees standing on them. */
export const isForest = (group: number) => group >= GROUP.whiteSpruce && group <= GROUP.mixed;

/** The group and the height in metres in a byte of the rasters. */
export const decode = (byte: number) => ({ group: byte >> 4, height: (byte & 15) * HEIGHT_STEP });

export interface VegIndex {
  version: number;
  cells: number;
  latSpan: number;
  lonSpan: number;
  /** South-west corner and file of each block. */
  blocks: [number, number, string][];
}

type Block = Uint8Array | null;

/** A tile's slice of the data, to put in a nearest-filtered texture. */
export interface Slice {
  size: number;
  /** RGBA, bottom row (south) first, as a texture wants it: R the group, G the height in metres, B 255 where there is data. */
  rgba: Uint8Array;
}

/**
 * Slice sizes: finer than the cells (about 100 m) on the closer tiles. The wide tiles (zoom 9 and 10) have one too, 128 cells a
 * side, each the commonest class of four points: without it the far ground has no land cover, and where a tile that has it meets
 * one that has not the colour changes along the tile's straight edge (#57).
 */
export const MIN_SLICE_ZOOM = 9;
export const sliceSize = (z: number) => (z < MIN_SLICE_ZOOM ? 0 : z >= 13 ? 32 : z >= 11 ? 64 : 128);

const MAX_BLOCKS = 12;

/**
 * The data around the aircraft. `loadIndex` and `loadBlock` fetch the list of blocks and the bytes of one
 * (decoded to one byte a cell); a failure leaves the places concerned without data, for the picture alone to show.
 */
export function createVegetation(loadIndex: () => Promise<VegIndex>, loadBlock: (file: string) => Promise<Uint8Array>) {
  let index: Promise<VegIndex | null> | null = null;
  const blocks = new Map<string, Block>();
  const loading = new Map<string, Promise<void>>();
  const lost = new Map<string, number>();

  const getIndex = () => (index ??= loadIndex().catch(() => {
    setTimeout(() => (index = null), 30000);
    return null;
  }));
  const key = (lat: number, lon: number) => `${lat},${lon}`;
  const corner = (ix: VegIndex, p: LatLon) => [Math.floor(p.lat / ix.latSpan) * ix.latSpan, Math.floor(p.lon / ix.lonSpan) * ix.lonSpan] as const;

  /** Fetches the block holding a position, if there is one and it is not yet here. */
  async function ensure(ix: VegIndex, p: LatLon) {
    const [lat, lon] = corner(ix, p), k = key(lat, lon);
    if (blocks.has(k)) {
      // Most recently used last, so the oldest goes first.
      const have = blocks.get(k)!;
      blocks.delete(k);
      blocks.set(k, have);
      return;
    }
    if (lost.has(k) && Date.now() - lost.get(k)! < 30000) return;
    let job = loading.get(k);
    if (!job) {
      const entry = ix.blocks.find(b => b[0] === lat && b[1] === lon);
      job = (entry ? loadBlock(entry[2]).then(
        data => {
          if (data.length !== ix.cells * ix.cells) throw new Error('vegetation block of the wrong size');
          blocks.set(k, data);
        },
        () => { lost.set(k, Date.now()); },
      ) : Promise.resolve().then(() => { blocks.set(k, null); })).finally(() => {
        loading.delete(k);
        while (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value!);
      });
      loading.set(k, job);
    }
    await job;
  }

  /** The byte for a position, 0 where there is no data or the block is not loaded. */
  function byteIn(ix: VegIndex, p: LatLon): number {
    const [lat, lon] = corner(ix, p), data = blocks.get(key(lat, lon));
    if (!data) return 0;
    const n = ix.cells;
    const row = Math.min(n - 1, Math.floor((lat + ix.latSpan - p.lat) / ix.latSpan * n));
    const col = Math.min(n - 1, Math.floor((p.lon - lon) / ix.lonSpan * n));
    return data[row * n + col];
  }

  let known: VegIndex | null = null;
  void getIndex().then(ix => { known = ix; });

  const byteAt = (p: LatLon): number | null => {
    if (!known) return null;
    const [lat, lon] = corner(known, p);
    if (!blocks.has(key(lat, lon))) {
      void ensure(known, p);
      return null;
    }
    return byteIn(known, p);
  };

  return {
    /** Land cover group at a position, or null while its block is on the way (0 where there is none). */
    classAt: (p: LatLon): number | null => {
      const b = byteAt(p);
      return b === null ? null : b >> 4;
    },
    /** Tree height in metres at a position, or null while its block is on the way. */
    heightAt: (p: LatLon): number | null => {
      const b = byteAt(p);
      return b === null ? null : decode(b).height;
    },
    /** The data over a tile, or null if there is none (too wide a tile, no data here, or it could not be fetched). */
    async slice(t: Tile): Promise<Slice | null> {
      const size = sliceSize(t.z);
      if (!size) return null;
      const ix = await getIndex();
      if (!ix) return null;
      const spots: LatLon[] = [];
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5], [0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]]) spots.push(tilePoint(t, u * 0.999, v * 0.999));
      await Promise.all(spots.map(p => ensure(ix, p)));
      const rgba = new Uint8Array(size * size * 4);
      let any = false;
      // A wide tile's cell holds several of the data's; it takes the commonest class (a forest seen from far is the
      // forest, not the lake that happens to lie at the cell's centre) and the mean height of that class.
      const grid = t.z < 11 ? 2 : 1;
      const counts = new Map<number, number>(), tall = new Map<number, number>();
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          counts.clear();
          tall.clear();
          for (let b = 0; b < grid * grid; b++) {
            // Texture rows run from the south edge up.
            const u = (i + (b % grid + 0.5) / grid) / size, v = 1 - (j + ((b / grid | 0) + 0.5) / grid) / size;
            const byte = byteIn(ix, tilePoint(t, u, v));
            const g = byte >> 4;
            if (!g) continue;
            counts.set(g, (counts.get(g) ?? 0) + 1);
            tall.set(g, (tall.get(g) ?? 0) + (byte & 15) * HEIGHT_STEP);
          }
          let best = 0, most = 0;
          for (const [g, n] of counts) if (n > most) { best = g; most = n; }
          const o = (j * size + i) * 4;
          if (best) {
            rgba[o] = best;
            rgba[o + 1] = Math.round(tall.get(best)! / most);
            rgba[o + 2] = 255;
            any = true;
          }
          rgba[o + 3] = 255;
        }
      }
      return any ? { size, rgba } : null;
    },
  };
}

export type Vegetation = ReturnType<typeof createVegetation>;

/** The index and blocks as the browser fetches them: PNGs of one grey byte a cell. */
export function remoteVegetation(base: string, download: (url: string) => Promise<Blob>) {
  return createVegetation(
    // The index is not cached: the blocks it names carry their version in their path.
    async () => {
      const res = await fetch(base + 'data/veg/index.json');
      if (!res.ok) throw new Error(`No vegetation index (${res.status})`);
      return await res.json() as VegIndex;
    },
    async file => {
      const image = await createImageBitmap(await download(new URL(base + 'data/veg/' + file, self.location.href).href), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const g = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!;
      g.drawImage(image, 0, 0);
      image.close();
      const rgba = g.getImageData(0, 0, g.canvas.width, g.canvas.height).data;
      const grey = new Uint8Array(rgba.length / 4);
      for (let i = 0; i < grey.length; i++) grey[i] = rgba[i * 4];
      return grey;
    },
  );
}
