/** The smallest share of full resolution worth drawing at. */
export const LEAST = 0.55;
/** Below this many frames a second, resolution is shed. */
export const SHED_FPS = 24;
/** Above this many frames a second, resolution may be taken back (a wide gap, so that it does not flutter). */
export const RISE_FPS = 50;

/**
 * The share of full resolution to draw at next, given the share now and how many
 * frames a second it gave. Slow machines shed pixels; quick ones take them back.
 * (`watch` in quality.ts adds the waiting that keeps the two from fluttering.)
 */
export function nextScale(scale: number, fps: number): number {
  if (fps < SHED_FPS) return Math.max(LEAST, scale * 0.85);
  if (fps > RISE_FPS) return Math.min(1, scale / 0.9);
  return scale;
}
