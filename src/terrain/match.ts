/**
 * The distant pictures come from the Sentinel satellite, which shows forest much darker than the
 * USGS pictures close up, and the two meet along a tile edge. When a USGS tile arrives over a
 * Sentinel one that covers the same ground, comparing the two tells how much the dark parts of
 * the Sentinel picture should be brightened for the edge to disappear.
 */
export type Gain = [number, number, number];

/**
 * The curve that takes the brightness of a Sentinel picture to that of the USGS one: the outputs for inputs of
 * (i / 8) squared, i = 0..8. Fitted by tools/imagery_match.py from 36 pairs of tiles of the same ground (histogram
 * matching of the brightness); it lifts forest by about half and leaves the brights nearly alone. The colour is
 * not matched channel by channel, which turned the distance rust red; only `DEFAULT_TINT` (less blue) is applied.
 */
export const CURVE_KNOTS: number[] = [0.000, 0.023, 0.093, 0.208, 0.359, 0.518, 0.661, 0.794, 1.000];
export const DEFAULT_TINT: Gain = [1.004, 1.0, 0.856];
/**
 * What each land cover group (GROUP in vegetation.ts) still needs after the curve and `DEFAULT_TINT`, 60 per cent of the
 * way to what the 36 tile pairs show (tools/imagery_match.py): the Sentinel mosaic has tundra and bare ground too red and
 * too little blue next to USGS, and birch and poplar the other way. 1 where there is too little to go on.
 */
export const CLASS_TINT: Gain[] = [
  [1.000, 1.000, 1.000],
  [1.000, 1.000, 1.000],
  [1.061, 1.013, 0.902],
  [1.022, 1.033, 1.007],
  [1.132, 1.001, 0.930],
  [1.139, 0.992, 0.926],
  [1.036, 1.019, 0.919],
  [0.953, 0.997, 1.044],
  [0.898, 1.013, 1.225],
  [0.974, 1.025, 0.980],
  [0.880, 0.936, 1.076],
  [1.000, 1.000, 1.000],
  [1.000, 1.000, 1.000],
  [1.060, 1.103, 1.228],
];
export const KNOT_COUNT = CURVE_KNOTS.length - 1;

/** The curve at a brightness (0 to 1); the same arithmetic as `satelliteCurve` in the terrain shader. */
export function curve(x: number): number {
  const u = Math.sqrt(Math.max(0, Math.min(1, x))) * KNOT_COUNT, i = Math.min(KNOT_COUNT - 1, Math.floor(u)), f = u - i;
  return CURVE_KNOTS[i] * (1 - f) + CURVE_KNOTS[i + 1] * f;
}

/** A Sentinel colour (0 to 1 a channel) as it would look in the USGS picture before the tint: the same hue, the matched brightness. */
export function applyCurve(rgb: ArrayLike<number>): Gain {
  const l = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2], k = l > 1e-4 ? curve(l) / l : 1;
  return [0, 1, 2].map(c => Math.min(1, rgb[c] * k)) as Gain;
}

/** What the shader assumes until a pair of pictures has been compared: the curve alone is right. */
export const DEFAULT_GAIN: Gain = DEFAULT_TINT;
/** What is left after the curve differs from place to place (season, sun, haze), so it stays modest. */
export const MIN_GAIN = 0.7, MAX_GAIN = 1.45;

const light = (d: ArrayLike<number>, i: number) => (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;

/**
 * What is left to brighten, per channel, once the curve has taken the coarse picture toward the same ground in a
 * fine one. Both are RGBA of the same size. Null where too little of it is ordinary ground (not snow or cloud).
 */
export function matchGain(coarse: ArrayLike<number>, fine: ArrayLike<number>, dark = 0.5, least = 12): Gain | null {
  const sums = [0, 0, 0, 0, 0, 0];
  let n = 0;
  for (let i = 0; i + 3 < coarse.length; i += 4) {
    // Land in both pictures, but not snow or cloud in either.
    if (light(coarse, i) > dark || light(fine, i) > 0.5 || light(coarse, i) < 0.01) continue;
    for (let c = 0; c < 3; c++) {
      sums[3 + c] += fine[i + c] / 255;
    }
    const seen = applyCurve([coarse[i] / 255, coarse[i + 1] / 255, coarse[i + 2] / 255]);
    for (let c = 0; c < 3; c++) sums[c] += seen[c];
    n++;
  }
  if (n < least) return null;
  return [0, 1, 2].map(c => Math.max(MIN_GAIN, Math.min(MAX_GAIN, sums[3 + c] / Math.max(sums[c], 1)))) as Gain;
}

/** Eases a new measurement into the running one. */
export const blend = (now: Gain, measured: Gain, weight = 0.3): Gain =>
  now.map((g, c) => g + (measured[c] - g) * weight) as Gain;
