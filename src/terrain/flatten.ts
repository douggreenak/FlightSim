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

const CLEAR_M = 900, CLEAR_HALF_M = 60, CLEAR_SPLAY = 0.1;

/**
 * Whether a place lies in the funnel off either end of a runway, where airports
 * keep the trees cut so that aircraft can come and go over them.
 */
export function createClearway(strips: Strip[]) {
  return function clear(p: LatLon): boolean {
    for (const { a, b } of strips) {
      if (Math.abs(p.lat - a.lat) > 0.08 || Math.abs(p.lon - a.lon) > 0.2) continue;
      const k = M_PER_DEG * Math.cos((a.lat * Math.PI) / 180);
      const bx = (b.lon - a.lon) * k, by = (b.lat - a.lat) * M_PER_DEG, length = Math.hypot(bx, by);
      const px = (p.lon - a.lon) * k, py = (p.lat - a.lat) * M_PER_DEG;
      const along = (px * bx + py * by) / length, beside = Math.abs(px * by - py * bx) / length;
      // How far out past whichever end.
      const out = Math.max(-along, along - length);
      if (out > 0 && out < CLEAR_M && beside < CLEAR_HALF_M + CLEAR_SPLAY * out) return true;
    }
    return false;
  };
}

/** Whether a spot is on a runway or its shoulders. */
export function createRunwayCheck(strips: Strip[]) {
  return function on(p: LatLon): boolean {
    return strips.some(({ a, b, widthFt }) => {
      if (Math.abs(p.lat - a.lat) > 0.06 || Math.abs(p.lon - a.lon) > 0.15) return false;
      const k = M_PER_DEG * Math.cos((a.lat * Math.PI) / 180);
      const bx = (b.lon - a.lon) * k, by = (b.lat - a.lat) * M_PER_DEG, length = Math.hypot(bx, by);
      const px = (p.lon - a.lon) * k, py = (p.lat - a.lat) * M_PER_DEG;
      const along = (px * bx + py * by) / length, beside = Math.abs(px * by - py * bx) / length;
      // The overrun at each end is paved or gravel as well.
      return along > -70 && along < length + 70 && beside < (widthFt * 0.3048) / 2 + 4;
    });
  };
}
