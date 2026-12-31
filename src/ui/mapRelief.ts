/**
 * Shaded relief for the map's ground: the sim's own elevation tiles, lit from the north west and tinted by height,
 * kept dark and quiet so that the stations, routes and names drawn over it stay easy to read. Pure functions;
 * `mapBase.ts` samples the heights and paints the result.
 */
export const SEA: readonly [number, number, number] = [27, 70, 104];

const STOPS: [number, [number, number, number]][] = [
  [1, [24, 40, 30]], [250, [32, 48, 34]], [600, [50, 56, 38]], [1000, [66, 62, 46]],
  [1500, [86, 80, 68]], [2200, [116, 112, 106]], [3200, [168, 170, 176]], [6000, [230, 232, 238]],
];

/** The colour of ground at a height in metres: green lowlands, brown hills, grey rock, white above the snow line. */
export function tint(heightM: number): [number, number, number] {
  if (!(heightM > 0.5)) return [SEA[0], SEA[1], SEA[2]];
  if (heightM <= STOPS[0][0]) return [...STOPS[0][1]];
  for (let i = 1; i < STOPS.length; i++) {
    if (heightM <= STOPS[i][0]) {
      const [h0, c0] = STOPS[i - 1], [h1, c1] = STOPS[i], f = (heightM - h0) / (h1 - h0);
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return [...STOPS[STOPS.length - 1][1]];
}

// Light from the upper left (north west on the map), 45 degrees up.
const LIGHT = (() => { const l = [-0.5, 0.5, 0.7], n = Math.hypot(l[0], l[1], l[2]); return l.map(v => v / n); })();

/** Brightness of a slope: 1 on the flat, more where it faces the light, less where it turns away. `east` and `north` are rises per metre. */
export function shade(east: number, north: number, exaggeration = 3): number {
  const nx = -east * exaggeration, ny = -north * exaggeration, length = Math.hypot(nx, ny, 1);
  const lit = (nx * LIGHT[0] + ny * LIGHT[1] + LIGHT[2]) / length, flat = LIGHT[2];
  return Math.max(0.35, Math.min(1.7, 0.55 + (lit - flat) * 1.5 + 0.45));
}

/**
 * The elevation-tile zoom whose pixels are about half a cell of the map's relief grid, so that a handful of tiles
 * serve the whole picture and a zoomed-out map does not ask for hundreds. `cellNm` is the size of one cell.
 */
export function reliefZoom(cellNm: number, latitude: number): number {
  const cellM = cellNm * 1852, mpp = 156543.03 * Math.max(0.2, Math.cos((latitude * Math.PI) / 180));
  return Math.max(3, Math.min(11, Math.round(Math.log2(mpp / cellM)) + 1));
}

/**
 * Colours a grid of heights (metres, row by row, NaN where a tile has not arrived) into `rgba`.
 * `cellM` is the ground distance between neighbouring cells. Returns how many cells had no height yet.
 * Unknown cells are left clear (alpha 0), so that the plain land colour shows through until the tile comes.
 */
export function paintRelief(heights: Float32Array, cols: number, rows: number, cellM: number, rgba: Uint8ClampedArray): number {
  let missing = 0;
  const at = (c: number, r: number, fallback: number) => {
    const h = heights[Math.max(0, Math.min(rows - 1, r)) * cols + Math.max(0, Math.min(cols - 1, c))];
    return Number.isNaN(h) ? fallback : h;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = (r * cols + c) * 4, h = heights[r * cols + c];
      if (Number.isNaN(h)) { rgba[i + 3] = 0; missing++; continue; }
      // Screen rows run down, so north is toward smaller r.
      const east = (at(c + 1, r, h) - at(c - 1, r, h)) / (2 * cellM), north = (at(c, r - 1, h) - at(c, r + 1, h)) / (2 * cellM);
      const [red, green, blue] = tint(h), light = h > 0.5 ? shade(east, north) : 1;
      rgba[i] = red * light; rgba[i + 1] = green * light; rgba[i + 2] = blue * light; rgba[i + 3] = 255;
    }
  }
  return missing;
}
