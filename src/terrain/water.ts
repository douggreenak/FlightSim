import { tileWidthM, tileXY, type Tile } from './tiles';

/** Each body of water is a list of rings; each ring is lat, lon, lat, lon and so on. */
export type Water = number[][][];

const SIZE = 256;
/** How far round a building the ground counts as built up, metres. */
const TOWN_M = 90;

/** Draws rivers and lakes into a mask for one map tile. */
export function createWater() {
  let bodies: { rings: number[][]; s: number; n: number; w: number; e: number }[] = [];

  let buildings: [number, number][] = [];

  return {
    /** Buildings as [lat, lon]: among them, dark ground is shadow rather than an unmapped pond. */
    town(data: ArrayLike<number>[]) {
      buildings = data.map(b => [b[0], b[1]]);
    },
    load(data: Water) {
      bodies = data.map(rings => {
        const lats = rings.flatMap(r => r.filter((_, i) => i % 2 === 0)), lons = rings.flatMap(r => r.filter((_, i) => i % 2));
        return {
          rings, s: lats.reduce((a, b) => Math.min(a, b)), n: lats.reduce((a, b) => Math.max(a, b)),
          w: lons.reduce((a, b) => Math.min(a, b)), e: lons.reduce((a, b) => Math.max(a, b)),
        };
      });
    },
    get loaded() { return bodies.length > 0; },
    /** Red where there is water and green where it is built up, north at the top; null for neither. */
    mask(tile: Tile): OffscreenCanvas | null {
      const lon = (x: number) => (x / 2 ** tile.z) * 360 - 180;
      const lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** tile.z))) * 180) / Math.PI;
      const north = lat(tile.y), south = lat(tile.y + 1), west = lon(tile.x), east = lon(tile.x + 1);
      const here = bodies.filter(b => b.n > south && b.s < north && b.e > west && b.w < east);
      const reach = TOWN_M / (111320 * Math.cos((north * Math.PI) / 180));
      const built = buildings.filter(([la, lo]) => la > south - reach && la < north + reach && lo > west - reach && lo < east + reach);
      if (!here.length && !built.length) return null;
      const canvas = new OffscreenCanvas(SIZE, SIZE), g = canvas.getContext('2d')!;
      g.fillStyle = '#000';
      g.fillRect(0, 0, SIZE, SIZE);
      g.fillStyle = '#f00';
      for (const body of here) {
        g.beginPath();
        for (const ring of body.rings) {
          for (let i = 0; i < ring.length; i += 2) {
            const p = tileXY({ lat: ring[i], lon: ring[i + 1] }, tile.z);
            const x = (p.x - tile.x) * SIZE, y = (p.y - tile.y) * SIZE;
            if (i) g.lineTo(x, y);
            else g.moveTo(x, y);
          }
          g.closePath();
        }
        g.fill('evenodd'); // Islands are the inner rings.
      }
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = '#0f0';
      const r = (TOWN_M / tileWidthM(tile)) * SIZE;
      for (const [la, lo] of built) {
        const p = tileXY({ lat: la, lon: lo }, tile.z);
        g.fillRect((p.x - tile.x) * SIZE - r, (p.y - tile.y) * SIZE - r, r * 2, r * 2);
      }
      return canvas;
    },
  };
}
