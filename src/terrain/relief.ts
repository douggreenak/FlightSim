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

/** Metres to add to the ground height at a position, given the height from the elevation tiles. */
export function relief(p: LatLon, heightM: number, spacingM = 0): number {
  const t = Math.max(0, Math.min(1, (heightM - FROM_M) / (FULL_M - FROM_M)));
  if (t <= 0) return 0;
  const reach = t * t * (3 - 2 * t);
  const x = p.lon * 111320 * Math.cos((p.lat * Math.PI) / 180), y = p.lat * 111320;
  let sum = 0;
  LAYERS.forEach(([wave, tall], i) => {
    if (wave < spacingM * POINTS) return;
    // Crests are sharp and valleys between them are broad, as on a ridge line.
    const ridge = 1 - Math.abs(2 * value(x / wave + i * 31.7, y / wave - i * 17.3) - 1);
    sum += (ridge - 0.5) * 2 * tall;
  });
  return sum * reach;
}
