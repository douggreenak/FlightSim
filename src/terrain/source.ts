import type { LatLon } from '../nav/geo';
import { children, decodeHeight, DEM_ZOOM, tileKey, tileXY, type Tile } from './tiles';

// USGS is sharp close up but has no tiles at zoom 9 to 11 in interior Alaska, so
// distant ground comes from Sentinel-2 cloudless 2016 (CC BY 4.0; later years are not).
const IMAGERY = (t: Tile) => t.z >= 12
  ? `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${t.z}/${t.y}/${t.x}`
  : `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${t.z}/${t.y}/${t.x}.jpg`;
const ELEVATION = (t: Tile) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tileKey(t)}.png`;

const MAX_ACTIVE = 8;
let active = 0;
const waiting: (() => void)[] = [];

/** Fetches a tile once and keeps it in the browser for later visits. */
async function download(url: string): Promise<Blob> {
  // Cache storage is only available on https and localhost.
  const cache = 'caches' in self ? await caches.open('tiles-v1').catch(() => null) : null;
  const hit = await cache?.match(url);
  if (hit) return hit.blob();
  if (active >= MAX_ACTIVE) await new Promise<void>(go => waiting.push(go));
  else active++;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    void cache?.put(url, res.clone()).catch(() => { /* storage full */ });
    return await res.blob();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

const flipped = async (t: Tile) => createImageBitmap(await download(IMAGERY(t)), { imageOrientation: 'flipY' });

/** The picture of a tile. A sharp one is made from the four tiles below it, twice as fine. */
export async function imagery(t: Tile, sharp = false): Promise<ImageBitmap> {
  if (!sharp) return flipped(t);
  try {
    const parts = await Promise.all(children(t).map(flipped));
    const canvas = new OffscreenCanvas(512, 512), g = canvas.getContext('2d')!;
    // Each part is already upside down, so the northern pair goes at the bottom.
    parts.forEach((part, i) => {
      g.drawImage(part, (i % 2) * 256, i < 2 ? 256 : 0);
      part.close();
    });
    return canvas.transferToImageBitmap();
  } catch {
    return flipped(t); // Some places have nothing finer.
  }
}

export interface Dem { tile: Tile; heights: Float32Array }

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
        for (let i = 0; i < 65536; i++) heights[i] = decodeHeight(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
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
    if (dem) return sample(dem, p);
    load(tile).catch(() => { /* retried later */ });
    return null;
  }

  return { load, sample, heightAt };
}
