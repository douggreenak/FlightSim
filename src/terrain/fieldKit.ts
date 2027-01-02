import type { LatLon } from '../nav/geo';
import { unit } from './tiedowns';

/**
 * The small-field kit: what a bush strip has beside its runway that the map does not draw. From nothing but the airport's own record
 * (its runway's ends, width and surface) each small field gets a cleared gravel apron a short taxi off the runway, a hut or two behind it,
 * tie-down dots in a row on it, and a cluster of fuel drums by the nearer hut. Everything is placed from the airport's id, so the same
 * field always looks the same, and nothing is stored: this is a few numbers per field.
 */

const M_PER_DEG = 111320;

/** A runway as the kit sees it. */
export interface KitRunway { a: LatLon; b: LatLon; widthM: number }

/** A flat frame on the ground: origin, and the unit vectors of "along the runway" and "to its left", both as (east, north). */
export interface Frame { origin: LatLon; along: [number, number]; left: [number, number]; lengthM: number }

/** The frame of a runway: u metres along it from end a, v metres to the left of its heading. */
export function frameOf(r: KitRunway): Frame {
  const kLon = M_PER_DEG * Math.cos((r.a.lat * Math.PI) / 180);
  const e = (r.b.lon - r.a.lon) * kLon, n = (r.b.lat - r.a.lat) * M_PER_DEG, length = Math.hypot(e, n) || 1;
  const along: [number, number] = [e / length, n / length];
  return { origin: r.a, along, left: [-along[1], along[0]], lengthM: length };
}

/** The latitude and longitude of the place u metres along a frame and v metres to its left. */
export function placeAt(f: Frame, u: number, v: number): LatLon {
  const east = f.along[0] * u + f.left[0] * v, north = f.along[1] * u + f.left[1] * v;
  return { lat: f.origin.lat + north / M_PER_DEG, lon: f.origin.lon + east / (M_PER_DEG * Math.cos((f.origin.lat * Math.PI) / 180)) };
}

export interface Hut { u: number; v: number; width: number; depth: number; height: number; /** Whether a lit window faces the apron. */ lit: boolean; colour: string }
export interface Kit {
  /** The airport's code (what the placing was seeded from). */
  id: string;
  frame: Frame;
  /** Which side of the runway (1 left, -1 right) the apron is on, as the sign of v. */
  side: 1 | -1;
  /** The cleared gravel: the apron, and the taxi lane from the runway's edge to it, as rectangles (u0, v0, u1, v1). */
  gravel: [number, number, number, number][];
  huts: Hut[];
  /** Tie-down dots, as (u, v). */
  dots: [number, number][];
  /** Fuel drums, as (u, v) of each drum's centre. */
  drums: [number, number][];
  /** Where the yard lamp stands (on a pole by the nearer hut), and the middle of the kit: what the night pool is centred on. */
  lamp: [number, number];
  centre: [number, number];
}

/** A runway longer than this (metres) is a real airport's, with its own ramps drawn by the map. */
export const SMALL_FIELD_M = 1900;
/** The clear gap between the runway's edge and the apron's nearest side, metres. */
const GAP_M = 38;
const APRON = { long: 64, deep: 34 };

/** Whether a field gets the kit: a short runway, paved or not. */
export const wantsKit = (runway: KitRunway | null): boolean => !!runway && frameOf(runway).lengthM <= SMALL_FIELD_M;

/** The kit of a small field, from its code and runway. */
export function planKit(id: string, runway: KitRunway): Kit {
  const frame = frameOf(runway);
  const seed = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
  const side: 1 | -1 = unit(seed, 1) < 0.5 ? 1 : -1;
  const near = runway.widthM / 2 + GAP_M;
  // Not at the far end: somewhere in the middle third of the runway, and clear of the windsock (which stands 300 m in, on the left).
  const mid = frame.lengthM * (0.42 + 0.2 * unit(seed, 2));
  const u0 = mid - APRON.long / 2, u1 = mid + APRON.long / 2;
  const v0 = side * near, v1 = side * (near + APRON.deep);
  const lo = Math.min(v0, v1), hi = Math.max(v0, v1);
  // The lane from the runway's shoulder to the apron: 9 m wide, at the apron's runway-ward end.
  const laneU = side === 1 ? u0 + 10 : u1 - 10 - 9;
  const edge = side * (runway.widthM / 2 + 3);
  const gravel: Kit['gravel'] = [[u0, lo, u1, hi], [laneU, Math.min(edge, side * near), laneU + 9, Math.max(edge, side * near)]];
  // Huts behind the apron (away from the runway), one or two, turned to the runway.
  const far = side * (near + APRON.deep + 7);
  const count = unit(seed, 3) < 0.55 ? 2 : 1;
  const huts: Hut[] = [];
  const colours = ['#8a3b2e', '#5f6f63', '#b8b4a4', '#4d5f74', '#7c6a4b'];
  for (let k = 0; k < count; k++) {
    const big = k === 0;
    const width = big ? 9 + 3 * unit(seed, 4) : 5 + unit(seed, 5), depth = big ? 6 + unit(seed, 6) : 4;
    huts.push({
      u: mid + (k === 0 ? -9 : 11) + (unit(seed, 7 + k) - 0.5) * 4, v: far + (k === 0 ? 0 : 3 * side), width, depth, height: big ? 3.3 : 2.7,
      lit: k === 0 || unit(seed, 9) < 0.5, colour: colours[Math.floor(unit(seed, 10 + k) * colours.length)],
    });
  }
  // Tie-down dots: a pair at the wings and one at the tail of each of up to five places in a row along the apron.
  const dots: [number, number][] = [];
  const places = 4 + Math.floor(unit(seed, 12) * 2), pitch = (APRON.long - 16) / (places - 1), rowV = side * (near + 13);
  for (let k = 0; k < places; k++) {
    const u = u0 + 8 + k * pitch;
    dots.push([u, rowV - 4.2], [u, rowV + 4.2], [u, rowV + 7.5 * side]);
  }
  // Fuel drums: two short rows of drums on their ends beside the big hut, some of them toppled into a loose heap.
  const drums: [number, number][] = [];
  const from: [number, number] = [huts[0].u + huts[0].width / 2 + 2.2, huts[0].v - side * 0.5];
  const n = 4 + Math.floor(unit(seed, 13) * 4);
  for (let k = 0; k < n; k++) drums.push([from[0] + (k % 3) * 0.75 + (unit(seed, 14, k) - 0.5) * 0.15, from[1] + Math.floor(k / 3) * 0.8 * side + (unit(seed, 15, k) - 0.5) * 0.15]);
  return {
    id, frame, side, gravel, huts, dots, drums,
    lamp: [huts[0].u + huts[0].width / 2 + 1, huts[0].v - side * (huts[0].depth / 2 + 1.5)],
    centre: [mid, (lo + hi) / 2],
  };
}
