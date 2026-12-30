/** The smallest share of full resolution worth drawing at. */
export const LEAST = 0.55;

/**
 * The share of full resolution to draw at next, given the share now and how many
 * frames a second it gave. Slow machines shed pixels; quick ones take them back.
 */
export function nextScale(scale: number, fps: number): number {
  if (fps < 24) return Math.max(LEAST, scale * 0.85);
  if (fps > 50) return Math.min(1, scale / 0.9);
  return scale;
}
