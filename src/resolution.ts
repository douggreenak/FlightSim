/**
 * Resolution policy (#238). The picture is drawn at the screen's own sharpness and only sheds pixels after the cheaper
 * things (shadow size, tree count, glow) have been shed, never below a floor, and only for slowness that lasts.
 * The decisions themselves are `watch` in quality.ts; this file holds the numbers and the small pure helpers.
 */

/** The smallest share of full resolution on the Low tier and on phones (they have nothing else to shed). */
export const LEAST = 0.55;
/** The floor when the player keeps the picture sharp (the default): a little soft at worst, never badly so. */
export const LEAST_SHARP = 0.8;
/** The floor when the player would rather have frame rate than sharpness. */
export const LEAST_FAST = 0.6;

/** The smallest share of full resolution on this tier. */
export const floorFor = (tier: string, sharp: boolean): number => (tier === 'low' ? LEAST : sharp ? LEAST_SHARP : LEAST_FAST);

/** Below this many frames a second a second counts as slow on a 60 Hz screen (see `shedFpsFor`). */
export const SHED_FPS = 24;
/** A 60 Hz screen that holds 50 frames a second has room to spare (kept for the older tests; `canRise` is what the watch uses). */
export const RISE_FPS = 50;
/** Slow seconds in a row (counted from a steady start) before anything is shed: one hitch or a short load must not blur the picture. */
export const SHED_SECONDS = 3;
/** The share of a resolution step's worth of cost that a shed level (shadow size, trees, glow) is assumed to give back. */
export const SHED_GAIN = 0.9;

/** The display rates the browser's animation frames arrive at. */
const RATES = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 180, 240];

/**
 * The display's refresh rate, from the gaps between animation frames in milliseconds. A slow sim shows gaps of several
 * refreshes, so the quick end is used (the lower quartile, which catch-up frames after a hitch do not fool much), snapped to
 * a standard rate when it is within 8 percent of one. Null with too few usable gaps. Gaps over 100 ms (a hidden tab) and
 * under 3 ms (two callbacks in one refresh) are left out.
 */
export function estimateRefresh(gaps: readonly number[]): number | null {
  const ok = gaps.filter(g => g >= 3 && g <= 100).sort((a, b) => a - b);
  if (ok.length < 60) return null;
  const hz = 1000 / ok[Math.floor(ok.length * 0.25)];
  const near = RATES.reduce((a, b) => (Math.abs(b - hz) < Math.abs(a - hz) ? b : a));
  return Math.abs(near - hz) / near <= 0.08 ? near : Math.round(Math.max(24, Math.min(240, hz)));
}

/** Frames a second below which a second counts as slow: 24 on a 60 Hz screen, more on faster ones, at most 36. */
export const shedFpsFor = (refresh: number): number => Math.max(SHED_FPS, Math.min(36, 0.4 * refresh));

/** Frames a second that count as comfortable enough to try a richer tier: 55 on a 60 Hz screen, a little under the refresh rate on slower ones. */
export const comfortFpsFor = (refresh: number, comfort = 55): number => Math.min(comfort, refresh - 5);

/** A step back is taken when the predicted rate is this many times the slow threshold. */
export const RISE_MARGIN = 1.25;

/** One step of resolution: what the scale is after shedding or taking back a step. */
export const SCALE_STEP = 0.9;
export const lessScale = (scale: number, floor: number): number => Math.max(floor, scale * SCALE_STEP);
export const moreScale = (scale: number): number => Math.min(1, scale / SCALE_STEP);

/**
 * Whether taking one step back (resolution first, then a shed level) is likely to stay playable. The cost of drawing grows
 * with the pixels, so a step from `scale` to `next` is expected to cost up to (scale/next)^2 of the frame rate; a shed level
 * costs back `SHED_GAIN`. Taken back when what is left is still well over the slow threshold (1.25 times it, so that a step back does not land on the edge), or when the
 * screen's own refresh rate is being held anyway, so that a heavy scene at 30 to 50 frames a second cannot stay soft for ever.
 */
export function canRise(fps: number, scale: number, shed: number, refresh: number): boolean {
  if (scale >= 1 && shed <= 0) return false;
  const predicted = scale < 1 ? fps * (scale / moreScale(scale)) ** 2 : fps * SHED_GAIN;
  return predicted >= RISE_MARGIN * shedFpsFor(refresh) || fps >= refresh - 5;
}

/**
 * A probe for a resolution or shed level lost to slowness that has since gone: when the frame rate has been above the slow
 * threshold for this many seconds (times the flutter wait's growth) one step is taken back whatever the prediction says, and
 * if it proves too slow it is shed again and the next probe waits twice as long. Nothing can stay soft for ever.
 */
export const PROBE_SECONDS = 30;
