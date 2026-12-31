/**
 * The distant pictures come from the Sentinel satellite, which shows forest much darker than the
 * USGS pictures close up, and the two meet along a tile edge. When a USGS tile arrives over a
 * Sentinel one that covers the same ground, comparing the two tells how much the dark parts of
 * the Sentinel picture should be brightened for the edge to disappear.
 */
export type Gain = [number, number, number];

/** What the shader assumes until a pair of pictures has been compared. */
export const DEFAULT_GAIN: Gain = [1.7, 1.62, 1.55];
export const MIN_GAIN = 1.0, MAX_GAIN = 2.4;

const light = (d: ArrayLike<number>, i: number) => (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;

/**
 * Per-channel brightening that takes the dark ground in a coarse picture to the same ground in a
 * fine one. Both are RGBA of the same size. Null where too little of it is dark ground.
 */
export function matchGain(coarse: ArrayLike<number>, fine: ArrayLike<number>, dark = 0.2, least = 12): Gain | null {
  const sums = [0, 0, 0, 0, 0, 0];
  let n = 0;
  for (let i = 0; i + 3 < coarse.length; i += 4) {
    // Forest and shadow in the coarse picture, but not snow or cloud in the fine one.
    if (light(coarse, i) > dark || light(fine, i) > 0.45 || light(coarse, i) < 0.01) continue;
    for (let c = 0; c < 3; c++) {
      sums[c] += coarse[i + c];
      sums[3 + c] += fine[i + c];
    }
    n++;
  }
  if (n < least) return null;
  return [0, 1, 2].map(c => Math.max(MIN_GAIN, Math.min(MAX_GAIN, sums[3 + c] / Math.max(sums[c], 1)))) as Gain;
}

/** Eases a new measurement into the running one. */
export const blend = (now: Gain, measured: Gain, weight = 0.3): Gain =>
  now.map((g, c) => g + (measured[c] - g) * weight) as Gain;
