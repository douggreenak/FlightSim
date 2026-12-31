import type { LatLon } from '../nav/geo';

/**
 * The elevation tiles are about 17 m a pixel at best, which turns a jagged range into rounded
 * clay. Where the ground is high enough to be bare rock and ice, ridged noise is added on top,
 * as a function of position alone so that neighbouring tiles agree and the aircraft sees the
 * same ground as is drawn.
 */
const FROM_M = 1300, FULL_M = 2300;
/** Wavelength and height in metres of each layer of ridges, coarse to fine. */
const LAYERS: [number, number][] = [[620, 24], [260, 12], [115, 6]];
/** A layer needs this many mesh points a wavelength, or it would alias into spikes. */
const POINTS = 4;

function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise, 0 to 1. */
function value(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const top = hash(xi, yi) + (hash(xi + 1, yi) - hash(xi, yi)) * u;
  const bottom = hash(xi, yi + 1) + (hash(xi + 1, yi + 1) - hash(xi, yi + 1)) * u;
  return top + (bottom - top) * v;
}

/** Height of the elevation data at a position, for looking at the ground around a point. */
export type HeightAt = (p: LatLon) => number;
/**
 * How far (metres) round a point the ground is looked at to tell ridges from gullies. Fixed, and
 * the same for every mesh spacing: the aircraft's `heightAt` (spacing 17) and the drawn mesh must
 * add the same height at the same place.
 */
const AROUND_M = 55;
/** Height (metres) of one stratum of rock; also fixed, for the same reason. */
const BAND_M = 46;
/** The most (metres) that ledges may move the ground. */
const LEDGE_MAX_M = 20;
/** Past this mesh spacing erosion starts to fade out, and it is gone by the second: a mesh that coarse cannot hold a gully or a bench, and would only alias them. */
const FADE_FROM_M = 45, FADE_TO_M = 150;
/** Rock faces steeper than this (rise over run) are cut into ledges. */
const LEDGE_SLOPE = 0.75;

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Metres to add to the ground height at a position, given the height from the elevation tiles.
 *
 * With `around` (the elevation data itself) the ground is eroded as well as roughened: ridges are
 * sharpened and gullies and couloirs deepened by taking the ground's difference from its
 * surroundings a second time (an unsharp mask, which is what a stream does with a channel it
 * already has; with the look-around distance fixed, and faded out on meshes too coarse to hold it), steep faces are cut into ledges of rock, and the added ridges lose height on flat
 * ground so that glacier floors and cols stay level.
 */
export function relief(p: LatLon, heightM: number, spacingM = 0, around?: HeightAt): number {
  const t = Math.max(0, Math.min(1, (heightM - FROM_M) / (FULL_M - FROM_M)));
  if (t <= 0) return 0;
  const reach = t * t * (3 - 2 * t);
  const x = p.lon * 111320 * Math.cos((p.lat * Math.PI) / 180), y = p.lat * 111320;
  let steep = 1, sharpen = 0, ledges = 0;
  const erode = 1 - smooth(FADE_FROM_M, FADE_TO_M, spacingM);
  if (around) {
    const d = AROUND_M;
    const dLat = d / 111320, dLon = d / (111320 * Math.cos((p.lat * Math.PI) / 180));
    const e = around({ lat: p.lat, lon: p.lon + dLon }), w = around({ lat: p.lat, lon: p.lon - dLon });
    const n = around({ lat: p.lat + dLat, lon: p.lon }), s = around({ lat: p.lat - dLat, lon: p.lon });
    const slope = Math.hypot(e - w, n - s) / (2 * d);
    steep = smooth(0.12, 0.6, slope);
    // Crests rise and gullies sink; the more where the face is steep, and never by more than a few tens of metres.
    if (erode > 0) sharpen = Math.max(-30, Math.min(30, (heightM - (e + w + n + s) / 4) * (0.15 + 0.3 * steep))) * erode;
    // Strata: the face breaks into benches, the steeper the more.
    if (erode > 0) {
      const u = (heightM + 17 * Math.sin(x / 410 + y / 530)) / BAND_M, f = u - Math.floor(u);
      ledges = Math.max(-LEDGE_MAX_M, Math.min(LEDGE_MAX_M, (smooth(0.6, 0.95, f) - f) * BAND_M * 0.5 * smooth(LEDGE_SLOPE, LEDGE_SLOPE + 0.45, slope))) * erode;
    }
  }
  let sum = 0;
  LAYERS.forEach(([wave, tall], i) => {
    if (wave < spacingM * POINTS) return;
    // Crests are sharp and valleys between them are broad, as on a ridge line.
    const ridge = 1 - Math.abs(2 * value(x / wave + i * 31.7, y / wave - i * 17.3) - 1);
    sum += (ridge - 0.5) * 2 * tall * (around ? 0.2 + 0.8 * steep : 1);
  });
  return (sum + sharpen + ledges) * reach;
}
