import type { Tile } from './tiles';
import { tileXY } from './tiles';

/**
 * The land an airport occupies, as the ground shader needs it: the runways and taxiways as lines with a width, and the aprons as
 * outlines. From them each close tile gets a small mask (`airMask`) that tells the shader how far it is from airport pavement, so that
 * it can paint the unpaved land round it as mown grass (the aerial pictures show it as beige, swirled and ragged where the pavement
 * was cut out of them) and lay a soft shoulder of earth along the pavement edge instead of a hard line of pavement against grass.
 */
export interface AirZone {
  /** A line of pavement: its points as [lat, lon] and its width in metres. */
  lines: { points: [number, number][]; widthM: number }[];
  /** Outlines of pavement, as [lat, lon] pairs. */
  rings: [number, number][][];
}

/** Metres from the pavement's edge out to which the soft shoulder reaches, and the land is counted as the airport's. */
export const SHOULDER_M = 7;
export const LAND_M = 150;

/**
 * Steps of a soft edge: distances (metres from the pavement's edge) at which one more layer stops. Drawn on top of each other, each a
 * fixed share of full strength, they add up to a ramp that falls from one at the edge to nothing at the last distance.
 */
export const shoulderSteps = [1.5, 3, 4.5, SHOULDER_M];
export const landSteps = [12, 28, 48, 72, 105, LAND_M];

/** Whether anything of the zone can touch a tile's box (degrees, with the margin of the widest reach). */
export function zoneTouches(zone: AirZone, south: number, north: number, west: number, east: number): boolean {
  const pad = LAND_M / 111320, padLon = pad / Math.max(0.2, Math.cos(((south + north) / 2) * Math.PI / 180));
  const hit = (pts: [number, number][]) => {
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    for (const [la, lo] of pts) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
    return n + pad >= south && s - pad <= north && e + padLon >= west && w - padLon <= east;
  };
  return zone.lines.some(l => hit(l.points)) || zone.rings.some(r => r.length > 2 && hit(r));
}

/** The mask's size for a tile of this zoom: a metre or so a pixel on the closest tiles. */
export const maskSize = (zoom: number) => (zoom >= 15 ? 1024 : zoom >= 14 ? 512 : 256);

/**
 * Draws the mask for a tile, north at the top: red is inside pavement, green the soft shoulder round it (one at the edge, none a
 * few metres out), blue the airport's land (one near the pavement, falling away over 150 m). Null where nothing reaches the tile.
 */
export function airMask(zone: AirZone, tile: Tile, tileM: number, bounds: { south: number; north: number; west: number; east: number }): OffscreenCanvas | null {
  if (!zoneTouches(zone, bounds.south, bounds.north, bounds.west, bounds.east)) return null;
  const size = maskSize(tile.z), canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  g.lineJoin = g.lineCap = 'round';
  const px = size / tileM;
  const toPath = (points: [number, number][], close: boolean) => {
    const path = new Path2D();
    points.forEach(([la, lo], i) => {
      const p = tileXY({ lat: la, lon: lo }, tile.z);
      const x = (p.x - tile.x) * size, y = (p.y - tile.y) * size;
      if (i) path.lineTo(x, y);
      else path.moveTo(x, y);
    });
    if (close) path.closePath();
    return path;
  };
  const shapes = [
    ...zone.lines.filter(l => l.points.length > 1).map(l => ({ path: toPath(l.points, false), half: l.widthM / 2, ring: false })),
    ...zone.rings.filter(r => r.length > 2).map(r => ({ path: toPath(r, true), half: 0, ring: true })),
  ];
  // Blue first, the widest, then green, then red on top of the pavement itself.
  const layers: [string, number[]][] = [['0,0,255', landSteps], ['0,255,0', shoulderSteps]];
  for (const [rgb, steps] of layers) {
    g.strokeStyle = g.fillStyle = `rgba(${rgb},${1 / steps.length})`;
    for (const s of steps) {
      for (const shape of shapes) {
        g.lineWidth = (shape.half + s) * 2 * px;
        g.stroke(shape.path);
        if (shape.ring && s === steps[0]) g.fill(shape.path);
      }
    }
  }
  g.strokeStyle = g.fillStyle = 'rgb(255,0,0)';
  for (const shape of shapes) {
    g.lineWidth = Math.max(1, shape.half * 2 * px);
    g.stroke(shape.path);
    if (shape.ring) g.fill(shape.path);
  }
  return canvas;
}
