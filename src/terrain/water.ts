import { ROAD_WIDTH_M, type Road } from './roads';
import { tileWidthM, tileXY, type Tile } from './tiles';

/** Each body of water is a list of rings; each ring is lat, lon, lat, lon and so on. */
export type Water = number[][][];

const SIZE = 256, BUCKET = 12;
/** How far round a building the ground counts as built up, metres. */
const TOWN_M = 90;

/** How far either side of a bend its rounding reaches, metres. */
const BEND_M = 90;

/**
 * Where a ring of points (x, y, x, y) should curve: for each corner, the points it
 * leaves the straight edges, or null to keep it sharp, as the corners of a dug pond are.
 */
export function bends(ring: number[], reach: number): ([number, number, number, number] | null)[] {
  const n = ring.length / 2;
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + n - 1) % n) * 2, b = i * 2, c = ((i + 1) % n) * 2;
    const ix = ring[b] - ring[a], iy = ring[b + 1] - ring[a + 1], ox = ring[c] - ring[b], oy = ring[c + 1] - ring[b + 1];
    const into = Math.hypot(ix, iy), out = Math.hypot(ox, oy);
    // Only turns gentler than 60 degrees are river bends and shorelines.
    if (!into || !out || (ix * ox + iy * oy) / (into * out) < 0.5) return null;
    const back = Math.min(reach, into / 2) / into, on = Math.min(reach, out / 2) / out;
    return [ring[b] - ix * back, ring[b + 1] - iy * back, ring[b] + ox * on, ring[b + 1] + oy * on];
  });
}

/** Draws rivers and lakes into a mask for one map tile. */
export function createWater() {
  let bodies: { rings: number[][]; s: number; n: number; w: number; e: number }[] = [];

  let buildings: [number, number][] = [];
  // Roads by each zoom-12 map tile they pass through.
  let roads = new Map<string, Road[]>();

  return {
    /** Buildings as [lat, lon]: among them, dark ground is shadow rather than an unmapped pond. */
    town(data: ArrayLike<number>[]) {
      buildings = data.map(b => [b[0], b[1]]);
    },
    roads(data: Road[]) {
      roads = new Map();
      for (const road of data) {
        const at = road.points.map(p => tileXY(p, BUCKET));
        const xs = at.map(p => Math.floor(p.x)), ys = at.map(p => Math.floor(p.y));
        for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
          for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
            const key = `${x},${y}`;
            if (!roads.has(key)) roads.set(key, []);
            roads.get(key)!.push(road);
          }
        }
      }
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
    /** Red for water, green where built up and blue for roads, north at the top; null for none of them. */
    mask(tile: Tile): OffscreenCanvas | null {
      const lon = (x: number) => (x / 2 ** tile.z) * 360 - 180;
      const lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** tile.z))) * 180) / Math.PI;
      const north = lat(tile.y), south = lat(tile.y + 1), west = lon(tile.x), east = lon(tile.x + 1);
      const here = bodies.filter(b => b.n > south && b.s < north && b.e > west && b.w < east);
      const reach = TOWN_M / (111320 * Math.cos((north * Math.PI) / 180));
      const built = buildings.filter(([la, lo]) => la > south - reach && la < north + reach && lo > west - reach && lo < east + reach);
      // Far off, only the main roads are wide enough to show.
      const through = new Set<Road>();
      if (tile.z >= BUCKET - 1) {
        // The buckets this tile covers: one, or the two by two under a zoom-11 tile.
        const up = 2 ** (BUCKET - tile.z), of = (n: number) => [Math.floor(n * up), Math.ceil((n + 1) * up) - 1];
        const [x0, x1] = of(tile.x), [y0, y1] = of(tile.y);
        for (let x = x0; x <= x1; x++) {
          for (let y = y0; y <= y1; y++) {
            for (const road of roads.get(`${x},${y}`) ?? []) if (tile.z >= 14 || road.rank < 5) through.add(road);
          }
        }
      }
      if (!here.length && !built.length && !through.size) return null;
      // Roads need finer lines than water and towns do.
      const fine = through.size && tile.z >= 14 ? 2 : 1;
      const canvas = new OffscreenCanvas(SIZE * fine, SIZE * fine), g = canvas.getContext('2d')!;
      g.scale(fine, fine);
      g.fillStyle = '#000';
      g.fillRect(0, 0, SIZE, SIZE);
      g.fillStyle = '#f00';
      for (const body of here) {
        g.beginPath();
        for (const ring of body.rings) {
          const flat: number[] = [];
          for (let i = 0; i < ring.length; i += 2) {
            const p = tileXY({ lat: ring[i], lon: ring[i + 1] }, tile.z);
            flat.push((p.x - tile.x) * SIZE, (p.y - tile.y) * SIZE);
          }
          // A ring that repeats its first point would leave that corner sharp.
          const n = flat.length;
          if (n > 4 && flat[0] === flat[n - 2] && flat[1] === flat[n - 1]) flat.length -= 2;
          bends(flat, (BEND_M / tileWidthM(tile)) * SIZE).forEach((bend, i) => {
            const x = flat[i * 2], y = flat[i * 2 + 1];
            const [ax, ay] = bend ?? [x, y];
            if (i) g.lineTo(ax, ay);
            else g.moveTo(ax, ay);
            if (bend) g.quadraticCurveTo(x, y, bend[2], bend[3]);
          });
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
      g.strokeStyle = '#00f';
      g.lineJoin = g.lineCap = 'round';
      for (const road of through) {
        g.lineWidth = Math.max(0.8 / fine, (ROAD_WIDTH_M[road.rank] / tileWidthM(tile)) * SIZE);
        g.beginPath();
        for (const point of road.points) {
          const p = tileXY(point, tile.z);
          g.lineTo((p.x - tile.x) * SIZE, (p.y - tile.y) * SIZE);
        }
        g.stroke();
      }
      return canvas;
    },
  };
}
