/**
 * Ground-aware start. An aircraft set down on open country (a link with an altitude that lands in the hillside, a start away from any
 * airport) is placed by the height under its centre alone, so on a slope the nose wheel or a main wheel can be in the hill. This reads
 * the ground under the gear footprint, and when it is not level enough, moves the aircraft a short way to the nearest level ground
 * (never onto water), or, when there is none near, lifts it so the gear stands on the highest point under it. Airport starts (runways,
 * gates) are not passed through here at all.
 */

const M_PER_DEG = 111320;

/** Where the wheels and the ends of the aircraft stand, metres: forward of the centre, the tail behind it, half the track. */
export interface Footprint { nose: number; tail: number; half: number }

export const LIGHT_FOOTPRINT: Footprint = { nose: 2.4, tail: -4.2, half: 1.5 };
export const JET_FOOTPRINT: Footprint = { nose: 12, tail: -16, half: 5 };

/** A spread of heights under the footprint above this (metres) is a slope or a lump the gear cannot all stand on. */
export const LEVEL_M = 0.35;
/** The distances tried from the start when looking for level ground, metres. */
export const SEARCH_M = [6, 12, 20, 30, 45, 65, 90];
const BEARINGS = 16;

export interface Spot { lat: number; lon: number }
/** Terrain height in metres at a place, or null where it is not known. */
export type HeightAt = (p: Spot) => number | null;

/** Footprint points (forward, right), metres. */
export function footprintPoints(fp: Footprint): [number, number][] {
  return [[0, 0], [fp.nose, 0], [fp.tail, 0], [-0.3 * fp.nose, fp.half], [-0.3 * fp.nose, -fp.half], [fp.tail, fp.half * 0.7], [fp.tail, -fp.half * 0.7]];
}

/** A place moved by a distance east and north, metres. */
export function offset(p: Spot, east: number, north: number): Spot {
  return { lat: p.lat + north / M_PER_DEG, lon: p.lon + east / (M_PER_DEG * Math.cos((p.lat * Math.PI) / 180)) };
}

/** The lowest and highest ground under the footprint at a place facing a heading (degrees true), or null when any of it is unknown. */
export function reach(p: Spot, headingTrue: number, fp: Footprint, heightAt: HeightAt): { lo: number; hi: number } | null {
  const h = (headingTrue * Math.PI) / 180, fwd = [Math.sin(h), Math.cos(h)], right = [Math.cos(h), -Math.sin(h)];
  let lo = Infinity, hi = -Infinity;
  for (const [f, r] of footprintPoints(fp)) {
    const v = heightAt(offset(p, fwd[0] * f + right[0] * r, fwd[1] * f + right[1] * r));
    if (v === null || !Number.isFinite(v)) return null;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return { lo, hi };
}

export interface GroundSpawn {
  lat: number; lon: number;
  /** The height the gear stands at there, metres (the highest ground under the footprint). */
  heightM: number;
  moved: boolean;
  lifted: boolean;
}

/**
 * Where to stand the aircraft. Level enough under the gear: where it is, at the highest ground under the footprint (which is the
 * height already set, to within the tolerance). Otherwise the nearest level ground that is not `blocked` (water), else lifted so that
 * the gear sits on the highest point under it. Null when the ground under the footprint is not known yet (nothing is changed then).
 */
export function spawnOnGround(at: Spot, headingTrue: number, fp: Footprint, heightAt: HeightAt, blocked: (p: Spot) => boolean = () => false): GroundSpawn | null {
  const here = reach(at, headingTrue, fp, heightAt);
  if (!here) return null;
  if (here.hi - here.lo <= LEVEL_M) return { ...at, heightM: here.hi, moved: false, lifted: false };
  let best: { p: Spot; range: number; hi: number; cost: number } | null = null;
  for (const radius of SEARCH_M) {
    for (let k = 0; k < BEARINGS; k++) {
      const a = (k / BEARINGS) * Math.PI * 2, p = offset(at, Math.sin(a) * radius, Math.cos(a) * radius);
      const r = reach(p, headingTrue, fp, heightAt);
      if (!r || r.hi - r.lo > LEVEL_M || blocked(p) || [[fp.nose, 0], [fp.tail, 0], [0, fp.half], [0, -fp.half]].some(([f, s]) => {
        const h = (headingTrue * Math.PI) / 180;
        return blocked(offset(p, Math.sin(h) * f + Math.cos(h) * s, Math.cos(h) * f - Math.sin(h) * s));
      })) continue;
      const cost = radius + (r.hi - r.lo) * 40;
      if (!best || cost < best.cost) best = { p, range: r.hi - r.lo, hi: r.hi, cost };
    }
    // The nearest ring with level ground is taken: no farther one is looked at.
    if (best) break;
  }
  if (best) return { ...best.p, heightM: best.hi, moved: true, lifted: false };
  return { ...at, heightM: here.hi, moved: false, lifted: true };
}
