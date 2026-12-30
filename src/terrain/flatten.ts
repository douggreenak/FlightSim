import type { LatLon } from '../nav/geo';

export interface Strip { a: LatLon & { elevFt: number }; b: LatLon & { elevFt: number }; widthFt: number }

const M_PER_DEG = 111320, FLAT_MARGIN_M = 45, BLEND_M = 120;

/**
 * Levels the ground under and beside runways to the FAA runway elevations,
 * blending into the surrounding terrain. Heights are in metres.
 */
export function createFlattener(strips: Strip[]) {
  return function flatten(p: LatLon, terrainM: number): number {
    let best = 0, height = 0;
    for (const { a, b, widthFt } of strips) {
      if (Math.abs(p.lat - a.lat) > 0.06 || Math.abs(p.lon - a.lon) > 0.15) continue;
      const k = M_PER_DEG * Math.cos((a.lat * Math.PI) / 180);
      const bx = (b.lon - a.lon) * k, by = (b.lat - a.lat) * M_PER_DEG;
      const px = (p.lon - a.lon) * k, py = (p.lat - a.lat) * M_PER_DEG;
      const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by)));
      const outside = Math.hypot(px - bx * t, py - by * t) - (widthFt * 0.3048) / 2 - FLAT_MARGIN_M;
      const weight = Math.max(0, Math.min(1, 1 - outside / BLEND_M));
      if (weight > best) {
        best = weight;
        height = (a.elevFt + (b.elevFt - a.elevFt) * t) * 0.3048;
      }
    }
    return terrainM + (height - terrainM) * best;
  };
}
