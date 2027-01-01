import type { LatLon } from '../nav/geo';
import { children, decodeHeight, DEM_ZOOM, tileKey, tileXY, type Tile } from './tiles';

// USGS is sharp close up but has no tiles at zoom 9 to 11 in interior Alaska, so
// distant ground comes from Sentinel-2 cloudless 2016 (CC BY 4.0; later years are not).
const USGS = (t: Tile) => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${t.z}/${t.y}/${t.x}`;
const SENTINEL = (t: Tile) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${t.z}/${t.y}/${t.x}.jpg`;
const ELEVATION = (t: Tile) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tileKey(t)}.png`;

const MAX_ACTIVE = 8;
let active = 0;
const waiting: (() => void)[] = [];

class Missing extends Error {
  constructor(readonly status: number, url: string) {
    super(`${status} for ${url}`);
  }
}

/** What has arrived from each map server, and what has not. */
const servers = new Map<string, { got: number; lost: number }>();
function tally(url: string, got: boolean) {
  const host = new URL(url).host, t = servers.get(host) ?? { got: 0, lost: 0 };
  servers.set(host, t);
  t[got ? 'got' : 'lost']++;
}

/** Map servers that have given nothing at all after several tries, as on a filtered network. */
export const unreachable = () => [...servers].filter(([, t]) => !t.got && t.lost >= 3).map(([host]) => host);

/** Fetches a tile once and keeps it in the browser for later visits. */
export async function download(url: string): Promise<Blob> {
  // Cache storage is only available on https and localhost.
  const cache = 'caches' in self ? await caches.open('tiles-v1').catch(() => null) : null;
  const hit = await cache?.match(url);
  if (hit) {
    tally(url, true);
    return hit.blob();
  }
  if (active >= MAX_ACTIVE) await new Promise<void>(go => waiting.push(go));
  else active++;
  try {
    const res = await fetch(url).catch(e => {
      tally(url, false);
      throw e;
    });
    // A tile that does not exist still shows the server is there.
    tally(url, res.ok || res.status === 404);
    if (!res.ok) throw new Missing(res.status, url);
    void cache?.put(url, res.clone()).catch(() => { /* storage full */ });
    return await res.blob();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

const bitmap = async (url: string) => createImageBitmap(await download(url), { imageOrientation: 'flipY' });

/** Tiles USGS has no picture of, so they are not asked for again. */
const absent = new Set<string>();
async function usgs(t: Tile): Promise<ImageBitmap> {
  if (absent.has(tileKey(t))) throw new Missing(404, USGS(t));
  try {
    return await bitmap(USGS(t));
  } catch (e) {
    if (e instanceof Missing && e.status === 404) absent.add(tileKey(t));
    throw e;
  }
}

export interface Picture {
  image: ImageBitmap;
  /** It came from the Sentinel satellite, whose pictures are darker. */
  sentinel: boolean;
}

/** The picture of a tile. A sharp one is made from the four tiles below it, twice as fine. */
export async function imagery(t: Tile, sharp = false): Promise<Picture> {
  if (t.z < 12) return { image: await bitmap(SENTINEL(t)), sentinel: true };
  try {
    if (!sharp) return { image: await usgs(t), sentinel: false };
    const parts = await Promise.all(children(t).map(usgs));
    const canvas = new OffscreenCanvas(512, 512), g = canvas.getContext('2d')!;
    // Each part is already upside down, so the northern pair goes at the bottom.
    parts.forEach((part, i) => {
      g.drawImage(part, (i % 2) * 256, i < 2 ? 256 : 0);
      part.close();
    });
    return { image: canvas.transferToImageBitmap(), sentinel: false };
  } catch (e) {
    if (sharp) return imagery(t); // Some places have nothing finer.
    // Parts of the interior have no close-up pictures at all.
    if (e instanceof Missing && e.status === 404) return { image: await bitmap(SENTINEL(t)), sentinel: true };
    throw e;
  }
}

export interface Dem { tile: Tile; heights: Float32Array }

/**
 * Bilinear height in metres like the tile's own sampling, but across the tile's edge: within half a pixel of it the missing
 * pixel is the neighbouring tile's (when that tile is loaded), not a copy of the edge pixel. Read with a single tile the
 * height steps by a whole pixel's worth of slope where two tiles meet (10 m or more in steep country), and an aircraft
 * flying low across the join sees the ground jump under it.
 */
export function sampleAcross(neighbour: (t: Tile) => Dem | undefined, dem: Dem, p: LatLon): number {
  const { tile, heights } = dem, xy = tileXY(p, tile.z);
  const fx0 = (xy.x - tile.x) * 256 - 0.5, fy0 = (xy.y - tile.y) * 256 - 0.5;
  const ix = Math.floor(fx0), iy = Math.floor(fy0), fx = fx0 - ix, fy = fy0 - iy;
  const pixel = (x: number, y: number) => {
    if (x >= 0 && x < 256 && y >= 0 && y < 256) return heights[y * 256 + x];
    const other = neighbour({ z: tile.z, x: tile.x + (x < 0 ? -1 : x > 255 ? 1 : 0), y: tile.y + (y < 0 ? -1 : y > 255 ? 1 : 0) });
    // Not loaded (or the edge of the world): the nearest pixel of this tile, as sampling a single tile does.
    if (!other) return heights[Math.max(0, Math.min(255, y)) * 256 + Math.max(0, Math.min(255, x))];
    return other.heights[((y + 256) % 256) * 256 + ((x + 256) % 256)];
  };
  return (pixel(ix, iy) * (1 - fx) + pixel(ix + 1, iy) * fx) * (1 - fy) + (pixel(ix, iy + 1) * (1 - fx) + pixel(ix + 1, iy + 1) * fx) * fy;
}

export function createElevation() {
  const loading = new Map<string, Promise<Dem>>();
  const ready = new Map<string, Dem>();

  function load(tile: Tile): Promise<Dem> {
    const key = tileKey(tile);
    let promise = loading.get(key);
    if (!promise) {
      promise = download(ELEVATION(tile)).then(async blob => {
        const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const g = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
        g.drawImage(image, 0, 0);
        const rgba = g.getImageData(0, 0, 256, 256).data;
        const heights = new Float32Array(65536);
        // The tiles carry the sea floor too: the sea is drawn and flown over at its surface.
        for (let i = 0; i < 65536; i++) heights[i] = Math.max(0, decodeHeight(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
        const dem = { tile, heights };
        ready.set(key, dem);
        return dem;
      });
      // Allow another try later if this one fails.
      promise.catch(() => setTimeout(() => loading.delete(key), 10000));
      loading.set(key, promise);
    }
    return promise;
  }

  /** Bilinear height in metres at a position, which may fall just outside the tile. */
  function sample({ tile, heights }: Dem, p: LatLon): number {
    const xy = tileXY(p, tile.z);
    const x = Math.max(0, Math.min(255, (xy.x - tile.x) * 256 - 0.5));
    const y = Math.max(0, Math.min(255, (xy.y - tile.y) * 256 - 0.5));
    const x0 = Math.min(254, Math.floor(x)), y0 = Math.min(254, Math.floor(y)), i = y0 * 256 + x0;
    const fx = x - x0, fy = y - y0;
    return (heights[i] * (1 - fx) + heights[i + 1] * fx) * (1 - fy) +
      (heights[i + 256] * (1 - fx) + heights[i + 257] * fx) * fy;
  }

  /** Terrain height under a position, or null while it is still loading. */
  function heightAt(p: LatLon, z = DEM_ZOOM): number | null {
    const xy = tileXY(p, z);
    const tile = { z, x: Math.floor(xy.x), y: Math.floor(xy.y) };
    const dem = ready.get(tileKey(tile));
    if (dem) return sampleAcross(t => ready.get(tileKey(t)), dem, p);
    load(tile).catch(() => { /* retried later */ });
    return null;
  }

  /** Like heightAt, but waits for the tile (up to a limit, in ms); null if it will not come, as when offline. */
  async function heightReady(p: LatLon, z = DEM_ZOOM, limitMs = 2000): Promise<number | null> {
    const xy = tileXY(p, z);
    const tile = { z, x: Math.floor(xy.x), y: Math.floor(xy.y) };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>(done => { timer = setTimeout(() => done(null), limitMs); });
    try {
      const dem = await Promise.race([load(tile).catch(() => null), late]);
      return dem ? sample(dem, p) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  return { load, sample, heightAt, heightReady };
}
