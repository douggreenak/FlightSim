import { roadWidth, TRACK, type Lot, type Road } from './roads';
import { tileWidthM, tileXY, type Tile } from './tiles';

/** Each body of water is a list of rings; each ring is lat, lon, lat, lon and so on. */
export type Water = number[][][];

const SIZE = 256, BUCKET = 12;
/**
 * How the shader reads the mask, in metres rather than texels. A tile's mask is 256 pixels (four times that near roads)
 * whatever its size, so a reach of "a few texels" was 7 m on one tile and 30 m on the next, and the shore band ended in
 * a straight line wherever tiles of two sizes met (#210). Both numbers are for the texture as drawn: `width` is its pixels across.
 */
export function maskReach(metres: number, tileM: number, width: number) {
  const texelM = tileM / width;
  return {
    /** The mip level whose blur is about `metres` wide, from 0 (as drawn) to 7. */
    lod: Math.min(7, Math.max(0, Math.log2(metres / texelM))),
    /** The step, in picture coordinates, that reaches `metres` out (never less than most of a texel, so that it still reads something new). */
    step: Math.max(metres, texelM * 0.75) / tileM,
  };
}

/**
 * Distance in pixels from each pixel to the nearest seed pixel (0 on a seed), the two-pass chamfer approximation
 * (a step across costs 1, a step on the diagonal 1.414). A grid with no seed comes back as `far` everywhere.
 */
export function distanceTo(seed: ArrayLike<number>, n: number, far = 1e6): Float32Array {
  const d = new Float32Array(n * n), D = Math.SQRT2;
  for (let i = 0; i < d.length; i++) d[i] = seed[i] ? 0 : far;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[i - n] + 1);
        if (x > 0) v = Math.min(v, d[i - n - 1] + D);
        if (x < n - 1) v = Math.min(v, d[i - n + 1] + D);
      }
      d[i] = v;
    }
  }
  for (let y = n - 1; y >= 0; y--) {
    for (let x = n - 1; x >= 0; x--) {
      const i = y * n + x;
      let v = d[i];
      if (x < n - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < n - 1) {
        v = Math.min(v, d[i + n] + 1);
        if (x < n - 1) v = Math.min(v, d[i + n + 1] + D);
        if (x > 0) v = Math.min(v, d[i + n - 1] + D);
      }
      d[i] = v;
    }
  }
  return d;
}

/**
 * How far the shore field reads, in metres: its 8 bits run from this far out from the water to this far in. The shader takes the
 * shoals, the wet bank and the soft shore from it (see `shoreField`).
 */
export const SHORE_RANGE_M = 120;

/**
 * A signed distance to the mapped shore for one tile, one byte a pixel, 256 pixels across, rows from the south (as a texture
 * that the shader reads with the map's own coordinates): 128 on the shore, more inland (water), less outside, clamped at
 * `SHORE_RANGE_M`. Null where the tile has no water. `water` is the mask's red channel at any size that 256 divides, `tileM` the
 * tile's width in metres.
 *
 * The shoals and the bank used to be read from blurred copies of the mask. A mask pixel is 5 to 80 metres, so a blur of
 * 25 metres was one pixel, and what came out was the pixel grid: straight-edged wedges of shoal across the lakes. A distance
 * is smooth between pixels whatever their size, and one read of it does what three reads of blurs did.
 */
export function shoreField(water: ArrayLike<number>, width: number, tileM: number, size = SIZE): Uint8Array | null {
  const stride = width / size, inside = new Uint8Array(size * size), outside = new Uint8Array(size * size);
  let wet = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // The strongest pixel of the block it stands for, so that a river narrower than a field pixel still counts.
      let top = 0;
      for (let j = 0; j < stride; j++) for (let i = 0; i < stride; i++) top = Math.max(top, water[(y * stride + j) * width + x * stride + i]);
      const on = top > 127;
      // Rows from the south.
      const k = (size - 1 - y) * size + x;
      inside[k] = on ? 1 : 0;
      outside[k] = on ? 0 : 1;
      wet += on ? 1 : 0;
    }
  }
  if (!wet) return null;
  const texelM = tileM / size, toOutside = distanceTo(outside, size), toInside = distanceTo(inside, size);
  const bytes = new Uint8Array(size * size);
  for (let k = 0; k < bytes.length; k++) {
    // The shore lies half a pixel from the centre of the last pixel of each kind.
    const metres = (inside[k] ? Math.min(toOutside[k], 1e4) - 0.5 : -(Math.min(toInside[k], 1e4) - 0.5)) * texelM;
    bytes[k] = Math.round(255 * Math.max(0, Math.min(1, 0.5 + metres / (2 * SHORE_RANGE_M))));
  }
  return bytes;
}

/** How far round a building the ground counts as built up, metres. */
const TOWN_M = 90;

/** What the blue of the map mask holds on a road: shoulder, track, gravel, asphalt, then painted lines. The shader reads these levels. */
export const ROAD_LEVEL = { shoulder: 46, track: 75, gravel: 100, asphalt: 140, edge: 220, centre: 255 };

/** One stroke along a road: its width in metres, the level it paints, and its dashes (on, off) in metres. */
export interface Stroke {
  width: number;
  level: number;
  dash?: [number, number];
  /** Metres to the left of the road's line (looking the way it is drawn); negative is to the right. */
  offset?: number;
}

/**
 * The strokes that paint a road of this rank, widest first. The pictures are 1 m a pixel at best, so
 * markings are only made for the closest tiles and the main roads; elsewhere a road is plain asphalt.
 */
export function roadStrokes(rank: number, zoom: number, pixelM: number, unpaved = false, divided = false): Stroke[] {
  const width = roadWidth(rank, unpaved), strokes: Stroke[] = [];
  // A track is two ruts through the trees, faint; a gravel road is plain gravel, with no lines or shoulders.
  if (rank === TRACK) return [{ width: Math.max(width, pixelM * 0.8), level: unpaved ? ROAD_LEVEL.track : ROAD_LEVEL.asphalt }];
  if (unpaved) return [{ width: Math.max(width, pixelM * 0.8), level: ROAD_LEVEL.gravel }];
  const marked = zoom >= 15 && rank <= 3 && pixelM <= 0.7;
  if (marked) strokes.push({ width: width + 3, level: ROAD_LEVEL.shoulder });
  if (marked) {
    // A white line along each edge, and between the lanes a yellow one, dashed where it is safe to pass.
    const line = Math.max(0.5, pixelM * 1.4);
    strokes.push({ width, level: ROAD_LEVEL.edge });
    strokes.push({ width: Math.max(0.5, width - 2 * line), level: ROAD_LEVEL.asphalt });
    if (divided) {
      // One carriageway of a divided road: white dashes between its lanes, and a solid yellow line on the left edge (the median side).
      const mark = Math.max(0.5, pixelM * 1.8);
      const lanes = width > 14 ? [-width / 6, width / 6] : [0];
      for (const offset of lanes) strokes.push({ width: Math.max(0.4, pixelM * 1.4), level: ROAD_LEVEL.edge, dash: [3, 9], offset });
      strokes.push({ width: mark, level: ROAD_LEVEL.centre, offset: width / 2 - line - mark / 2 });
    } else if (rank > 0) strokes.push({ width: Math.max(0.5, pixelM * 1.8), level: ROAD_LEVEL.centre, dash: rank <= 1 ? undefined : [3, 9] });
  } else {
    strokes.push({ width: Math.max(width, pixelM * 0.8), level: ROAD_LEVEL.asphalt });
  }
  return strokes;
}

/** How far either side of a bend its rounding reaches, metres. */
const BEND_M = 90;

/**
 * Where a ring of points (x, y, x, y) should curve: for each corner, the points it
 * leaves the straight edges, or null to keep it sharp, as the corners of a dug pond are.
 */
export function bends(ring: number[], reach: number, minCos = 0.5): ([number, number, number, number] | null)[] {
  const n = ring.length / 2;
  return Array.from({ length: n }, (_, i) => {
    const a = ((i + n - 1) % n) * 2, b = i * 2, c = ((i + 1) % n) * 2;
    const ix = ring[b] - ring[a], iy = ring[b + 1] - ring[a + 1], ox = ring[c] - ring[b], oy = ring[c + 1] - ring[b + 1];
    const into = Math.hypot(ix, iy), out = Math.hypot(ox, oy);
    // Only turns gentler than 60 degrees are river bends and shorelines.
    if (!into || !out || (ix * ox + iy * oy) / (into * out) < minCos) return null;
    const back = Math.min(reach, into / 2) / into, on = Math.min(reach, out / 2) / out;
    return [ring[b] - ix * back, ring[b + 1] - iy * back, ring[b] + ox * on, ring[b + 1] + oy * on];
  });
}

/**
 * A line (x, y, x, y, ...; x east, y south) moved sideways: `left` units to the left of the way it runs. Each corner is moved
 * along the mean of its two sides' normals, stretched to keep the width true (but never more than twice), so that it stays one line.
 */
export function offsetLine(flat: number[], left: number): number[] {
  const n = flat.length / 2, out: number[] = [];
  const side = (i: number): [number, number] => {
    const dx = flat[i * 2 + 2] - flat[i * 2], dy = flat[i * 2 + 3] - flat[i * 2 + 1], length = Math.hypot(dx, dy);
    return length < 1e-9 ? [0, 0] : [dy / length, -dx / length];
  };
  for (let i = 0; i < n; i++) {
    const a = i > 0 ? side(i - 1) : side(i), b = i < n - 1 ? side(i) : side(i - 1);
    let nx = a[0] + b[0], ny = a[1] + b[1];
    const length = Math.hypot(nx, ny);
    if (length < 1e-9) { nx = a[0]; ny = a[1]; } else { nx /= length; ny /= length; }
    const stretch = Math.min(2, 1 / Math.max(0.5, nx * a[0] + ny * a[1]));
    out.push(flat[i * 2] + nx * left * stretch, flat[i * 2 + 1] + ny * left * stretch);
  }
  return out;
}

/** How far either side of a vertex a road's rounding reaches, metres. */
const ROAD_BEND_M = 22;

/**
 * Traces an open line (x, y, x, y) on the path, rounding every vertex but the ends so a road
 * mapped as straight stretches reads as the smooth curve it was built as; hairpins too.
 */
export function curveLine(g: Pick<CanvasPath, 'moveTo' | 'lineTo' | 'quadraticCurveTo'>, line: number[], reach: number) {
  const n = line.length / 2;
  if (n < 3) {
    for (let i = 0; i < n; i++) (i ? g.lineTo : g.moveTo).call(g, line[i * 2], line[i * 2 + 1]);
    return;
  }
  const round = bends(line, reach, -0.95);
  g.moveTo(line[0], line[1]);
  for (let i = 1; i < n - 1; i++) {
    const bend = round[i], x = line[i * 2], y = line[i * 2 + 1];
    if (!bend) {
      g.lineTo(x, y);
      continue;
    }
    g.lineTo(bend[0], bend[1]);
    g.quadraticCurveTo(x, y, bend[2], bend[3]);
  }
  g.lineTo(line[n * 2 - 2], line[n * 2 - 1]);
}

/** Gravel roads go down first, so that the paved road that crosses one lies over it; then the lesser roads, so that the greater lie over them. */
export const paintOrder = (a: Road, b: Road) => +!!b.unpaved - +!!a.unpaved || b.rank - a.rank;

/** Whether the point (lon, lat) lies inside the ring (lat, lon, lat, lon, ...). */
function inside(x: number, y: number, ring: number[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i + 1], yi = ring[i], xj = ring[j + 1], yj = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Which rings of one body of water are islands (holes) and which are shore. A ring lying wholly within an odd number
 * of the others is an island. Rings that only overlap one another are both water: filling them even-odd would
 * punch a translucent wedge out of the river wherever two outlines run over each other.
 */
export function islands(rings: number[][]): boolean[] {
  if (rings.length < 2) return rings.map(() => false);
  // Most rings lie far from one another: the boxes rule those out cheaply.
  const boxes = rings.map(ring => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < ring.length; k += 2) {
      x0 = Math.min(x0, ring[k + 1]); x1 = Math.max(x1, ring[k + 1]); y0 = Math.min(y0, ring[k]); y1 = Math.max(y1, ring[k]);
    }
    return [x0, x1, y0, y1];
  });
  return rings.map((ring, i) => {
    const step = Math.max(1, Math.floor(ring.length / 2 / 12));
    let depth = 0;
    for (let j = 0; j < rings.length; j++) {
      if (j === i) continue;
      const a = boxes[i], b = boxes[j];
      if (a[0] < b[0] || a[1] > b[1] || a[2] < b[2] || a[3] > b[3]) continue;
      let within = 0, tried = 0;
      for (let k = 0; k < ring.length; k += step * 2, tried++) if (inside(ring[k + 1], ring[k], rings[j])) within++;
      if (within === tried) depth++;
    }
    return depth % 2 === 1;
  });
}

/** Draws rivers and lakes into a mask for one map tile. */
export function createWater() {
  let bodies: { rings: number[][]; holes: boolean[]; s: number; n: number; w: number; e: number }[] = [];

  let buildings: [number, number][] = [];
  // Roads by each zoom-12 map tile they pass through.
  let roads = new Map<string, Road[]>();
  // Parking lots by the same buckets.
  let lots = new Map<string, Lot[]>();
  /** The zoom-12 buckets a set of points touches. */
  const bucketsOf = (points: { lat: number; lon: number }[]) => {
    const at = points.map(p => tileXY(p, BUCKET));
    const xs = at.map(p => Math.floor(p.x)), ys = at.map(p => Math.floor(p.y));
    const keys: string[] = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) for (let y = Math.min(...ys); y <= Math.max(...ys); y++) keys.push(`${x},${y}`);
    return keys;
  };

  return {
    /** Buildings as [lat, lon]: among them, dark ground is shadow rather than an unmapped pond. */
    town(data: ArrayLike<number>[]) {
      buildings = data.map(b => [b[0], b[1]]);
    },
    roads(data: Road[]) {
      roads = new Map();
      for (const road of data) {
        for (const key of bucketsOf(road.points)) {
          if (!roads.has(key)) roads.set(key, []);
          roads.get(key)!.push(road);
        }
      }
    },
    /** Parking lots: paved or gravel ground under the parked cars. */
    lots(data: Lot[]) {
      lots = new Map();
      for (const lot of data) {
        for (const key of bucketsOf(lot.ring)) {
          if (!lots.has(key)) lots.set(key, []);
          lots.get(key)!.push(lot);
        }
      }
    },
    load(data: Water) {
      bodies = data.map(rings => {
        const lats = rings.flatMap(r => r.filter((_, i) => i % 2 === 0)), lons = rings.flatMap(r => r.filter((_, i) => i % 2));
        return {
          rings, holes: islands(rings), s: lats.reduce((a, b) => Math.min(a, b)), n: lats.reduce((a, b) => Math.max(a, b)),
          w: lons.reduce((a, b) => Math.min(a, b)), e: lons.reduce((a, b) => Math.max(a, b)),
        };
      });
    },
    get loaded() { return bodies.length > 0; },
    /** Whether the point lies on mapped water (not on one of its islands). */
    at(lat: number, lon: number): boolean {
      for (const b of bodies) {
        if (lat < b.s || lat > b.n || lon < b.w || lon > b.e) continue;
        let water = false;
        b.rings.forEach((ring, i) => { if (!b.holes[i] && !water && inside(lon, lat, ring)) water = true; });
        if (water && !b.rings.some((ring, i) => b.holes[i] && inside(lon, lat, ring))) return true;
      }
      return false;
    },
    /** Whether any mapped water reaches into the tile (its box, so a few tiles that only have a body's corner are counted too). */
    touches(tile: Tile): boolean {
      const lon = (x: number) => (x / 2 ** tile.z) * 360 - 180;
      const lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** tile.z))) * 180) / Math.PI;
      const north = lat(tile.y), south = lat(tile.y + 1), west = lon(tile.x), east = lon(tile.x + 1);
      return bodies.some(b => b.n > south && b.s < north && b.e > west && b.w < east);
    },
    /** Red for water, green where built up and blue for roads, north at the top; null for none of them. */
    mask(tile: Tile): OffscreenCanvas | null {
      const lon = (x: number) => (x / 2 ** tile.z) * 360 - 180;
      const lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** tile.z))) * 180) / Math.PI;
      const north = lat(tile.y), south = lat(tile.y + 1), west = lon(tile.x), east = lon(tile.x + 1);
      const here = bodies.filter(b => b.n > south && b.s < north && b.e > west && b.w < east);
      const reach = TOWN_M / (111320 * Math.cos((north * Math.PI) / 180));
      const built = buildings.filter(([la, lo]) => la > south - reach && la < north + reach && lo > west - reach && lo < east + reach);
      // Far off, only the main roads are wide enough to show.
      const through = new Set<Road>(), parking = new Set<Lot>();
      if (tile.z >= BUCKET - 1) {
        // The buckets this tile covers: one, or the two by two under a zoom-11 tile.
        const up = 2 ** (BUCKET - tile.z), of = (n: number) => [Math.floor(n * up), Math.ceil((n + 1) * up) - 1];
        const [x0, x1] = of(tile.x), [y0, y1] = of(tile.y);
        for (let x = x0; x <= x1; x++) {
          for (let y = y0; y <= y1; y++) {
            for (const road of roads.get(`${x},${y}`) ?? []) if (tile.z >= 14 || road.rank < 5) through.add(road);
            if (tile.z >= 15) for (const lot of lots.get(`${x},${y}`) ?? []) parking.add(lot);
          }
        }
      }
      if (!here.length && !built.length && !through.size && !parking.size) return null;
      // Roads need finer lines than water and towns do, and the main roads of the closest tiles finer still.
      const main = tile.z >= 15 && [...through].some(r => r.rank <= 3);
      const fine = (through.size || parking.size) && tile.z >= 14 ? (main ? 4 : 2) : 1;
      // Read back later (the shore, the wet mask, the trees): drawn in software, so that reading it does not wait for the graphics card.
      const canvas = new OffscreenCanvas(SIZE * fine, SIZE * fine), g = canvas.getContext('2d', { willReadFrequently: true })!;
      g.scale(fine, fine);
      g.fillStyle = '#000';
      g.fillRect(0, 0, SIZE, SIZE);
      // Roads first, a line over the one it crosses where the greater road comes last; water, town and the rest add to them.
      g.lineJoin = g.lineCap = 'round';
      const pixelM = tileWidthM(tile) / (SIZE * fine);
      // Lots lie under the roads that serve them.
      for (const lot of parking) {
        const path = new Path2D();
        lot.ring.forEach((point, i) => {
          const p = tileXY(point, tile.z);
          const x = (p.x - tile.x) * SIZE, y = (p.y - tile.y) * SIZE;
          if (i) path.lineTo(x, y);
          else path.moveTo(x, y);
        });
        path.closePath();
        g.fillStyle = `rgb(0,0,${lot.unpaved ? ROAD_LEVEL.gravel : ROAD_LEVEL.asphalt})`;
        g.fill(path);
      }
      for (const road of [...through].sort(paintOrder)) {
        const path = new Path2D();
        const flat: number[] = [];
        for (const point of road.points) {
          const p = tileXY(point, tile.z);
          flat.push((p.x - tile.x) * SIZE, (p.y - tile.y) * SIZE);
        }
        curveLine(path, flat, (ROAD_BEND_M / tileWidthM(tile)) * SIZE);
        for (const stroke of roadStrokes(road.rank, tile.z, pixelM, road.unpaved, road.divided)) {
          let where = path;
          if (stroke.offset) {
            where = new Path2D();
            curveLine(where, offsetLine(flat, (stroke.offset / tileWidthM(tile)) * SIZE), (ROAD_BEND_M / tileWidthM(tile)) * SIZE);
          }
          g.lineWidth = (stroke.width / tileWidthM(tile)) * SIZE;
          g.strokeStyle = `rgb(0,0,${stroke.level})`;
          g.setLineDash(stroke.dash ? stroke.dash.map(m => (m / tileWidthM(tile)) * SIZE) : []);
          g.lineCap = stroke.dash ? 'butt' : 'round';
          g.stroke(where);
        }
      }
      g.setLineDash([]);
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = '#f00';
      // One ring as a closed path, its corners rounded.
      const trace = (target: Pick<CanvasPath, 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'closePath'>, ring: number[]) => {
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
          if (i) target.lineTo(ax, ay);
          else target.moveTo(ax, ay);
          if (bend) target.quadraticCurveTo(x, y, bend[2], bend[3]);
        });
        target.closePath();
      };
      let scratch: OffscreenCanvas | null = null;
      for (const body of here) {
        const holes = body.holes;
        if (!holes.some(Boolean)) {
          // Overlapping rivers and bends add up to full water, never to a gap.
          for (const ring of body.rings) {
            const path = new Path2D();
            trace(path, ring);
            g.fill(path);
          }
          continue;
        }
        // Islands are cut out of this body alone, not out of the water of its neighbours.
        if (!scratch) scratch = new OffscreenCanvas(SIZE * fine, SIZE * fine);
        const s = scratch.getContext('2d', { willReadFrequently: true })!;
        s.setTransform(fine, 0, 0, fine, 0, 0);
        s.globalCompositeOperation = 'source-over';
        s.clearRect(0, 0, SIZE, SIZE);
        s.fillStyle = '#f00';
        body.rings.forEach((ring, i) => {
          if (holes[i]) return;
          const path = new Path2D();
          trace(path, ring);
          s.fill(path);
        });
        s.globalCompositeOperation = 'destination-out';
        body.rings.forEach((ring, i) => {
          if (!holes[i]) return;
          const path = new Path2D();
          trace(path, ring);
          s.fill(path);
        });
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(scratch, 0, 0);
        g.restore();
      }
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
