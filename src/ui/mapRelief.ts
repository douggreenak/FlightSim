/**
 * Shaded relief for the map's ground: the sim's own elevation tiles, lit from the north west and tinted by height,
 * kept dark and quiet so that the stations, routes and names drawn over it stay easy to read. Pure functions;
 * `mapBase.ts` samples the heights and paints the result.
 */
export const SEA: readonly [number, number, number] = [27, 70, 104];

const STOPS: [number, [number, number, number]][] = [
  [1, [28, 46, 34]], [250, [38, 58, 40]], [600, [62, 70, 46]], [1000, [82, 76, 52]],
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
  return Math.max(0.3, Math.min(1.85, 0.55 + (lit - flat) * 2.1 + 0.45));
}

/**
 * How much the slopes are exaggerated for cells of a given ground size: a zoomed-out map averages a hill over
 * several miles, so its slopes are gentle and need more help to show than those of a map of the neighbourhood.
 */
export const exaggerationFor = (cellM: number): number => Math.min(9, 4 + cellM / 1200);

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
      const [red, green, blue] = tint(h), light = h > 0.5 ? shade(east, north, exaggerationFor(cellM)) : 1;
      rgba[i] = red * light; rgba[i + 1] = green * light; rgba[i + 2] = blue * light; rgba[i + 3] = 255;
    }
  }
  return missing;
}

const FEET = 3.28084;

/** The height between contour lines, in feet, for a map radius: a line every so often that the hills read but the flat is left clear. */
export function contourStepFt(radiusNm: number): number {
  return radiusNm <= 10 ? 250 : radiusNm <= 20 ? 500 : radiusNm <= 50 ? 1000 : radiusNm <= 90 ? 2000 : 4000;
}

/**
 * Contour lines over a grid of heights, drawn a pixel wide into `rgba` (width x height, north up as the grid is): every line of
 * `stepFt` feet, each fifth one stronger. Heights are read between grid cells (bilinear), so the lines are smooth, not stair-stepped.
 * Cells with no height, and the sea, get none. Returns how many pixels were marked.
 */
export function paintContours(heights: Float32Array, cols: number, rows: number, width: number, height: number, stepFt: number, rgba: Uint8ClampedArray): number {
  const stepM = stepFt / FEET;
  let marked = 0;
  const above = new Int32Array(width);
  // Whole levels of the row above, to compare with; NaN rows have no level.
  const NONE = -1e9;
  const level = (x: number, y: number): number => {
    const gx = Math.max(0, Math.min(cols - 1, ((x + 0.5) / width) * cols - 0.5)), gy = Math.max(0, Math.min(rows - 1, ((y + 0.5) / height) * rows - 0.5));
    const c = Math.floor(gx), r = Math.floor(gy), fx = gx - c, fy = gy - r, c1 = Math.min(cols - 1, c + 1), r1 = Math.min(rows - 1, r + 1);
    const a = heights[r * cols + c], b = heights[r * cols + c1], d = heights[r1 * cols + c], e = heights[r1 * cols + c1];
    const v = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
    return Number.isNaN(v) || v < 2 ? NONE : Math.floor(v / stepM);
  };
  above.fill(NONE);
  for (let y = 0; y < height; y++) {
    let left = NONE;
    for (let x = 0; x < width; x++) {
      const now = level(x, y);
      // The line is the higher of the two levels that meet here: a ridge and a valley are drawn alike.
      let crossed = NONE;
      if (now !== NONE && left !== NONE && left !== now) crossed = Math.max(now, left);
      if (now !== NONE && above[x] !== NONE && above[x] !== now) crossed = Math.max(crossed, now, above[x]);
      if (crossed !== NONE) {
        const i = (y * width + x) * 4;
        rgba[i] = 236; rgba[i + 1] = 222; rgba[i + 2] = 190; rgba[i + 3] = crossed % 5 === 0 ? 120 : 64;
        marked++;
      }
      above[x] = now; left = now;
    }
  }
  return marked;
}

/** A hill top worth a spot height: where it lies in the grid and how high, in metres. */
export interface Spot { col: number; row: number; m: number }

/**
 * The highest points of a grid of heights: each is the top of everything within `reach` cells and stands at least `prominence`
 * metres above the lowest ground in that reach. Highest first, none closer than `reach` cells to a higher one, at most `count`.
 */
export function spotHeights(heights: Float32Array, cols: number, rows: number, reach: number, prominence: number, count: number): Spot[] {
  const found: Spot[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const h = heights[r * cols + c];
      if (!(h > 30)) continue;
      let top = true, low = h;
      for (let y = Math.max(0, r - reach); y <= Math.min(rows - 1, r + reach) && top; y++) {
        for (let x = Math.max(0, c - reach); x <= Math.min(cols - 1, c + reach); x++) {
          const v = heights[y * cols + x];
          if (v > h || (v === h && (y < r || (y === r && x < c)))) { top = false; break; }
          if (v < low) low = v;
        }
      }
      if (top && h - low >= prominence) found.push({ col: c, row: r, m: h });
    }
  }
  found.sort((a, b) => b.m - a.m);
  const kept: Spot[] = [];
  for (const spot of found) {
    if (kept.length >= count) break;
    if (kept.every(k => Math.hypot(k.col - spot.col, k.row - spot.row) > reach)) kept.push(spot);
  }
  return kept;
}
