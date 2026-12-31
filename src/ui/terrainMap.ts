import type { LatLon } from '../nav/geo';

/**
 * The terrain overlay of the navigation display (TERR), after the ground proximity display of a real
 * 737: dots coloured by how the ground compares with the aircraft's own altitude. The heights are the
 * sim's own elevation tiles, read at a zoom that suits the selected range.
 *
 * The idea of colouring terrain relative to the aircraft comes from the displays of the FlightGear
 * 737 models (GPL-2.0); the code is original.
 */
const FT = 3.28084;
const RAD = Math.PI / 180;

/** 0: not shown, 1 and 2: green (below the aircraft), 3: yellow (near it), 4: red (well above it). */
export type TerrainClass = 0 | 1 | 2 | 3 | 4;

/**
 * Colour of a spot of ground. Red is more than 2000 ft above the aircraft; yellow runs from 500 ft
 * below it (250 with the gear down, for landing) up to that; dense green is down to 1000 ft below,
 * light green down to 2000 ft; lower ground, and the sea, is not marked.
 */
export function terrainClass(groundFt: number, altFt: number, gearDown: boolean): TerrainClass {
  if (!(groundFt > 1)) return 0;
  const above = groundFt - altFt;
  if (above >= 2000) return 4;
  if (above >= (gearDown ? -250 : -500)) return 3;
  if (above >= -1000) return 2;
  if (above >= -2000) return 1;
  return 0;
}

/** Zoom of the elevation tiles for a range: no finer than half a dot, so that few tiles are needed. */
export function terrainZoom(rangeNm: number, latitude: number, radiusPx = 212, cellPx = 6): number {
  const cellM = (rangeNm * 1852 * cellPx) / radiusPx;
  const z = Math.log2((156543 * Math.max(0.2, Math.cos(latitude * RAD)) * 2) / cellM);
  return Math.max(3, Math.min(11, Math.round(z)));
}

export interface TerrainGrid {
  lat: Float64Array; lon: Float64Array;
  /** Ground height in feet, or NaN where the tiles have not arrived. */
  ft: Float32Array;
  count: number;
  /** Every cell has its height. */
  complete: boolean;
  /** Share of the cells that have a height, 0 to 1. */
  known: number;
}

/** The screen the grid is laid over: a half disc, its centre `cy` from the top, heading up. */
export interface Layout { radius: number; cell: number; below: number }
export const ND_LAYOUT: Layout = { radius: 212, cell: 6, below: 40 };

/**
 * Samples the ground on a regular grid of screen cells (heading up, the aircraft at the centre).
 * `sample` gives metres at a place for a zoom, or null while the tile is on its way.
 * Where a cell is much larger than the tiles' own pixels, the highest of five points is kept,
 * so that a peak between two dots is not missed.
 */
export function sampleGrid(own: LatLon, headingTrue: number, rangeNm: number, sample: (p: LatLon, z: number) => number | null, layout = ND_LAYOUT): TerrainGrid {
  const { radius, cell, below } = layout, z = terrainZoom(rangeNm, own.lat, radius, cell);
  const cols = Math.floor((2 * radius) / cell) + 1, rows = Math.floor((radius + below) / cell) + 1;
  const lat = new Float64Array(cols * rows), lon = new Float64Array(cols * rows), ft = new Float32Array(cols * rows);
  const scale = radius / rangeNm, cosH = Math.cos(headingTrue * RAD), sinH = Math.sin(headingTrue * RAD);
  const cosLat = Math.max(0.05, Math.cos(own.lat * RAD));
  const place = (x: number, y: number): LatLon => {
    const X = x / scale, Y = -y / scale;
    const east = X * cosH + Y * sinH, north = -X * sinH + Y * cosH;
    return { lat: own.lat + north / 60, lon: own.lon + east / (60 * cosLat) };
  };
  // More than one point per cell only when the cell spans several elevation pixels.
  const pixelM = (156543 * cosLat) / 2 ** z, spread = (rangeNm * 1852 * cell) / radius > pixelM * 2.5;
  const offsets: [number, number][] = spread ? [[0, 0], [-cell / 2, 0], [cell / 2, 0], [0, -cell / 2], [0, cell / 2]] : [[0, 0]];
  let n = 0, missing = 0;
  for (let j = 0; j < rows; j++) {
    const y = -radius + j * cell;
    for (let i = 0; i < cols; i++) {
      const x = -radius + i * cell;
      // The half disc above the aircraft, and the strip below it.
      if (y < 0 ? Math.hypot(x, y) > radius : false) continue;
      const centre = place(x, y);
      let best = -Infinity, unknown = false;
      for (const [dx, dy] of offsets) {
        const m = dx || dy ? sample(place(x + dx, y + dy), z) : sample(centre, z);
        if (m === null) { unknown = true; break; }
        if (m > best) best = m;
      }
      lat[n] = centre.lat; lon[n] = centre.lon;
      ft[n] = unknown ? NaN : best * FT;
      if (unknown) missing++;
      n++;
    }
  }
  return { lat, lon, ft, count: n, complete: missing === 0, known: n ? 1 - missing / n : 0 };
}

/** The highest ground of a grid, in feet, ignoring cells that are still unknown. */
export function peak(grid: TerrainGrid): number {
  let top = 0;
  for (let i = 0; i < grid.count; i++) if (grid.ft[i] > top) top = grid.ft[i];
  return top;
}

/**
 * Keeps the last grid, and makes another when the range or heading has changed, or about every
 * second (sooner while tiles are still arriving) as the aircraft moves on.
 */
export function createTerrainOverlay(sample: (p: LatLon, z: number) => number | null, layout = ND_LAYOUT) {
  let grid: TerrainGrid | null = null, made = { range: 0, heading: 0, at: -1e9 };
  return {
    grid(own: LatLon, headingTrue: number, rangeNm: number, now: number): TerrainGrid {
      const age = now - made.at, turned = Math.abs(((headingTrue - made.heading + 540) % 360) - 180);
      if (!grid || rangeNm !== made.range || (turned > 8 && age > 250) || age > (grid.complete ? 1200 : 500)) {
        grid = sampleGrid(own, headingTrue, rangeNm, sample, layout);
        made = { range: rangeNm, heading: headingTrue, at: now };
      }
      return grid;
    },
    forget() { grid = null; },
  };
}
